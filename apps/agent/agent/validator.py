"""Validator — validate tool arguments before execution.

Architecture
------------
Single concern: validate tool arguments before execution. Combines:

* Pydantic schema validation (structural) — replaces Zod ``safeParse``.
* Permission check (delegated to ``PermissionManager``).
* Basic sanitization (Pydantic strips unknown keys, applies defaults).
* Duplicate-prevention hint (caller-supplied via ``recent_calls``).

Returns either the parsed, typed args or a structured validation error.

Ported verbatim in behaviour from
``packages/shared/src/ai/validator/validator.ts``. The TS version takes a
``ToolRegistry``; here we accept a plain ``dict`` mapping tool name -> spec,
where each spec exposes ``name``, ``input_model`` (a Pydantic model class),
and ``permission``. The real tool specs arrive in Task 7.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from pydantic import BaseModel, ValidationError

from agent.permissions import PermissionManager, ToolPermission


class ToolSpec(Protocol):
    """Structural shape Validator reads from a tool spec."""

    name: str
    input_model: type[BaseModel]
    permission: ToolPermission


@dataclass(frozen=True)
class ValidationSuccess:
    ok: bool  # always True
    tool: ToolSpec
    args: Any
    requires_confirmation: bool | None = None


@dataclass(frozen=True)
class ValidationFailure:
    ok: bool  # always False
    tool_name: str
    errors: list[str]
    requires_confirmation: bool | None = None


ValidationResult = ValidationSuccess | ValidationFailure


class Validator:
    """Validate tool args against a registry + permission policy."""

    def __init__(
        self,
        registry: dict[str, ToolSpec],
        permissions: PermissionManager,
    ) -> None:
        self._registry = registry
        self._permissions = permissions

    def validate(
        self,
        tool_name: str,
        raw_args: Any,
        recent_calls: set[str] | None = None,
    ) -> ValidationResult:
        tool = self._registry.get(tool_name)
        if tool is None:
            return ValidationFailure(
                ok=False, tool_name=tool_name, errors=[f"Unknown tool: {tool_name}"]
            )

        # Parse with Pydantic. ``model_validate`` raises ValidationError on bad
        # input; we catch it to mirror Zod's non-throwing ``safeParse``.
        try:
            parsed = tool.input_model.model_validate(raw_args)
        except ValidationError as exc:
            errors = [_format_error(e) for e in exc.errors()]
            return ValidationFailure(ok=False, tool_name=tool_name, errors=errors)

        # Permission gate.
        decision = self._permissions.can_execute(tool, parsed.model_dump())
        if not decision.allowed:
            return ValidationFailure(
                ok=False,
                tool_name=tool_name,
                errors=[decision.reason or "Permission denied."],
                requires_confirmation=decision.requires_confirmation,
            )

        # Lightweight duplicate prevention: same tool + serialised *raw* args
        # within a single turn. Callers pass a Set of ``toolName:jsonArgs`` keys
        # built from the raw (pre-default) arguments, matching the dispatcher.
        key = f"{tool_name}:{_json_stringify(raw_args)}"
        if recent_calls is not None and key in recent_calls:
            return ValidationFailure(
                ok=False,
                tool_name=tool_name,
                errors=["Duplicate tool call within the same turn."],
            )

        return ValidationSuccess(
            ok=True,
            tool=tool,
            args=parsed.model_dump(),
            requires_confirmation=decision.requires_confirmation,
        )


def _format_error(err: Any) -> str:
    """Map a Pydantic error to ``path: msg`` (TS ``path.join('.')``).

    Accepts either a plain dict or a Pydantic ``ErrorDetails`` instance (both
    expose ``loc`` and ``msg`` keys via ``get``).
    """
    loc = err.get("loc") or ()
    path = ".".join(str(p) for p in loc) or "(root)"
    msg = err.get("msg", "")
    return f"{path}: {msg}"


def _json_stringify(value: Any) -> str:
    """Serialise raw args for duplicate detection, mirroring TS ``JSON.stringify``.

    Uses compact separators (no spaces) to match the JS output exactly, so
    duplicate-detection keys built by the dispatcher line up with the keys
    produced here.
    """
    import json

    return json.dumps(value, separators=(",", ":"))
