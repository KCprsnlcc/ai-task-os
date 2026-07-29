"""Tool base — ToolContext, ToolSpec, build_structured_tool, build_tools.

Architecture
------------
Single concern: define the per-run context and the static specification of a
tool, and bridge a ``ToolSpec`` into a LangChain ``StructuredTool``.

Because ``ToolContext`` is per-run (it carries the user id, the TaskService
instance, and a correlation id), tools are declared once as ``ToolSpec``
objects (module-level, static) and materialised into ``StructuredTool``
instances per run via ``build_tools(ctx)``. ``ALL_TOOL_SPECS`` lives in
``agent.tools`` (the package ``__init__``); ``build_tools`` imports it lazily
to avoid a circular import.

Ported from ``packages/shared/src/ai/types.ts`` (``Tool``, ``ToolContext``)
and ``packages/shared/src/ai/tools/index.ts``.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from langchain_core.tools import StructuredTool
from pydantic import BaseModel

from agent.permissions import ToolPermission
from agent.task_service import TaskService

# A tool's execute function receives the validated input model and the run
# context, and returns an awaitable JSON-serialisable result.
ToolExecute = Callable[[Any, "ToolContext"], Awaitable[Any]]

# Progress event emitted through ``ToolContext.on_progress`` (mirrors the TS
# ``ToolProgressEvent``).
ToolProgressEvent = dict[str, Any]


@dataclass
class ToolContext:
    """Everything a tool needs at execution time (per-run).

    Mirrors the TS ``ToolContext``: ``userId``, ``service``, ``correlationId``,
    an optional cancellation ``signal`` (an ``asyncio.Event`` set on abort),
    and an optional ``on_progress`` callback for streaming UI feedback.
    """

    user_id: str
    service: TaskService
    correlation_id: str
    signal: asyncio.Event | None = None
    on_progress: Callable[[ToolProgressEvent], None] | None = None


@dataclass
class ToolSpec:
    """Static specification of a tool, mirroring the TS ``Tool`` interface.

    ``retry`` mirrors the TS ``{ maxAttempts, backoffMs }`` override (``None``
    means "use RetryManager defaults"). ``output_model`` is kept for parity but
    is not enforced at runtime — LangChain ``StructuredTool`` only validates
    inputs.
    """

    name: str
    description: str
    permission: ToolPermission
    input_model: type[BaseModel]
    output_model: type[BaseModel] | None
    examples: list[str]
    retry: dict[str, int] | None
    execute: ToolExecute


def build_structured_tool(spec: ToolSpec, ctx: ToolContext) -> StructuredTool:
    """Bridge a ``ToolSpec`` into a LangChain ``StructuredTool``.

    The tool validates incoming kwargs against ``spec.input_model`` and then
    delegates to ``spec.execute`` with the run's ``ToolContext``.
    """

    async def _run(**kwargs: Any) -> Any:
        validated = spec.input_model.model_validate(kwargs)
        return await spec.execute(validated, ctx)

    return StructuredTool.from_function(
        name=spec.name,
        description=spec.description,
        args_schema=spec.input_model,
        coroutine=_run,
    )


def build_tools(ctx: ToolContext) -> list[StructuredTool]:
    """Materialise every ``ToolSpec`` in ``ALL_TOOL_SPECS`` for a run.

    Imported lazily to avoid a circular import (``agent.tools`` imports this
    module to define the specs).
    """
    from agent.tools import ALL_TOOL_SPECS

    return [build_structured_tool(spec, ctx) for spec in ALL_TOOL_SPECS]
