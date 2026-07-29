"""Executor — run a single validated tool call end-to-end.

Architecture
------------
Single concern: run a single validated tool call end-to-end with timeout,
retry, progress reporting, telemetry, and best-effort rollback.

Flow:
  validate → permission → progress(validated) →
  retry-with-timeout(execute) → progress(success|failed) →
  log tool call + telemetry → return structured result

Rollback: tools that mutate state may register a compensating action. If a
later step in a plan fails, the Dispatcher can call ``rollback()`` on prior
executions. Tools themselves are encouraged to be idempotent; rollback is a
safety net, not the primary mechanism.

Ported verbatim in behaviour from
``packages/shared/src/ai/executor/executor.ts``. ``TOOL_TIMEOUT_MS=15000``
and ``MAX_RETRIES=2`` match ``packages/shared/src/constants.ts``.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

from agent.retry import RetryManager
from agent.tools.base import ToolContext, ToolSpec
from agent.validator import ValidationFailure, ValidationSuccess, Validator

# Mirrors packages/shared/src/constants.ts.
TOOL_TIMEOUT_MS = 15_000
MAX_RETRIES = 2

# A rollback is an async no-arg callback that reverses a mutation.
Rollback = Callable[[], Awaitable[None]]


@dataclass(frozen=True)
class ExecutionSuccess:
    """Successful execution result (mirrors TS ``ExecutionSuccess``)."""

    ok: bool  # always True
    tool_name: str
    args: Any
    result: Any
    duration_ms: int
    attempts: int
    rollback: Rollback | None = None


@dataclass(frozen=True)
class ExecutionFailure:
    """Failed execution result (mirrors TS ``ExecutionFailure``)."""

    ok: bool  # always False
    tool_name: str
    args: Any
    error: str
    duration_ms: int
    attempts: int
    validation_errors: list[str] | None = None
    requires_confirmation: bool | None = None


ExecutionResult = ExecutionSuccess | ExecutionFailure


class Executor:
    """Orchestrate a single tool call: validate → progress → retry+timeout → log → rollback.

    Mirrors the TS ``Executor``. Constructed with a ``Validator`` and a
    ``RetryManager``; an optional ``timeout_ms`` overrides the default
    ``TOOL_TIMEOUT_MS``.
    """

    def __init__(
        self,
        validator: Validator,
        retry: RetryManager,
        timeout_ms: int | None = None,
    ) -> None:
        self._validator = validator
        self._retry = retry
        self._timeout_ms = timeout_ms if timeout_ms is not None else TOOL_TIMEOUT_MS

    async def execute(
        self,
        tool_name: str,
        raw_args: Any,
        ctx: ToolContext,
        recent_calls: set[str] | None = None,
    ) -> ExecutionResult:
        """Run a single tool call end-to-end and return a structured result."""
        started_at = datetime.now(UTC)
        start = _now_ms()

        validation = self._validator.validate(tool_name, raw_args, recent_calls)
        if not validation.ok:
            assert isinstance(validation, ValidationFailure)
            duration_ms = _elapsed_ms(start)
            return ExecutionFailure(
                ok=False,
                tool_name=tool_name,
                args=raw_args,
                error="; ".join(validation.errors),
                duration_ms=duration_ms,
                attempts=0,
                validation_errors=list(validation.errors),
                requires_confirmation=validation.requires_confirmation,
            )

        assert isinstance(validation, ValidationSuccess)
        tool = cast(ToolSpec, validation.tool)
        args = validation.args
        _emit_progress(ctx, tool_name, "validated")

        retry_opts = tool.retry or {"maxAttempts": MAX_RETRIES, "backoffMs": 200}
        timeout_ms = self._timeout_ms

        try:
            _emit_progress(ctx, tool_name, "executing")
            # The validator returns a plain dict (``model_dump()``); the tool
            # execute functions expect the Pydantic model instance, so we
            # re-materialise it here (a cheap second parse).
            model = tool.input_model.model_validate(args)

            outcome = await self._retry.with_retry(
                lambda: _with_timeout(tool.execute(model, ctx), timeout_ms),
                retry_opts,
            )
            duration_ms = _elapsed_ms(start)
            _emit_progress(ctx, tool_name, "success")

            await _record_tool_call(
                ctx,
                tool_name,
                args,
                outcome.result,
                "success",
                None,
                started_at,
                duration_ms,
                outcome.attempts,
            )

            return ExecutionSuccess(
                ok=True,
                tool_name=tool_name,
                args=args,
                result=outcome.result,
                duration_ms=duration_ms,
                attempts=outcome.attempts,
                rollback=build_rollback(tool_name, args, ctx),
            )
        except Exception as err:
            duration_ms = _elapsed_ms(start)
            message = str(err) if isinstance(err, Exception) else str(err)
            _emit_progress(ctx, tool_name, "failed", message)

            max_attempts = _retry_max_attempts(retry_opts)
            await _record_tool_call(
                ctx,
                tool_name,
                args,
                None,
                "failed",
                message,
                started_at,
                duration_ms,
                max_attempts,
            )

            return ExecutionFailure(
                ok=False,
                tool_name=tool_name,
                args=args,
                error=message,
                duration_ms=duration_ms,
                attempts=max_attempts,
            )


def _now_ms() -> int:
    return int(datetime.now(UTC).timestamp() * 1000)


def _elapsed_ms(start: int) -> int:
    return _now_ms() - start


def _emit_progress(
    ctx: ToolContext, tool_name: str, stage: str, message: str | None = None
) -> None:
    """Forward a progress event to ``ctx.on_progress`` if present (best-effort)."""
    if ctx.on_progress is None:
        return
    event: dict[str, Any] = {"toolName": tool_name, "stage": stage}
    if message is not None:
        event["message"] = message
    ctx.on_progress(event)


async def _with_timeout(awaitable: Awaitable[Any], ms: int) -> Any:
    """Race an awaitable against a timeout, mirroring TS ``withTimeout``.

    Raises ``TimeoutError("Tool timed out after {ms}ms")`` on expiry so the
    ``RetryManager`` recognises it as retryable (message contains "timeout").
    """
    try:
        return await asyncio.wait_for(awaitable, timeout=ms / 1000.0)
    except TimeoutError as exc:
        raise TimeoutError(f"Tool timed out after {ms}ms") from exc


def _retry_max_attempts(opts: Any) -> int:
    """Extract ``maxAttempts`` from a retry opts dict/dataclass."""
    if isinstance(opts, dict):
        return int(opts.get("maxAttempts") or opts.get("max_attempts") or MAX_RETRIES)
    return getattr(opts, "max_attempts", MAX_RETRIES)


async def _record_tool_call(
    ctx: ToolContext,
    tool_name: str,
    args: Any,
    result: Any,
    status: str,
    error: str | None,
    started_at: datetime,
    duration_ms: int,
    retry_count: int,
) -> None:
    """Record a tool call via ``ctx.service.record_tool_call`` (best-effort).

    Observability is best-effort; never fail a tool because logging failed.
    """
    call: dict[str, Any] = {
        "conversationId": None,
        "messageId": None,
        "toolName": tool_name,
        "arguments": args if isinstance(args, dict) else {},
        "result": result,
        "status": status,
        "error": error,
        "correlationId": ctx.correlation_id,
        "startedAt": started_at.isoformat(),
        "finishedAt": datetime.now(UTC).isoformat(),
        "durationMs": duration_ms,
        "retryCount": retry_count,
    }
    with contextlib.suppress(Exception):
        # Observability is best-effort; never fail a tool because logging failed.
        await ctx.service.record_tool_call(ctx.user_id, call)


def build_rollback(tool_name: str, args: Any, ctx: ToolContext) -> Rollback | None:
    """Build a best-effort compensating action for a successful mutation.

    Only the common cases are covered; unknown tools have no rollback. Mirrors
    the TS ``buildRollback`` switch.
    """
    a = args if isinstance(args, dict) else {}
    task_id = str(a.get("id")) if "id" in a else None

    if tool_name == "complete_task" and task_id is not None:

        async def _rb() -> None:
            await ctx.service.uncomplete_task(ctx.user_id, task_id)

        return _rb

    if tool_name == "archive_task" and task_id is not None:

        async def _rb() -> None:
            await ctx.service.restore_task(ctx.user_id, task_id)

        return _rb

    if tool_name == "uncomplete_task" and task_id is not None:

        async def _rb() -> None:
            await ctx.service.complete_task(ctx.user_id, task_id)

        return _rb

    if tool_name == "restore_task" and task_id is not None:

        async def _rb() -> None:
            await ctx.service.archive_task(ctx.user_id, task_id)

        return _rb

    return None
