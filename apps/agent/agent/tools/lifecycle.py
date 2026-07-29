"""Tools: complete_task, uncomplete_task, archive_task, restore_task, duplicate_task.

Ported verbatim (names, descriptions, permissions, schemas, execute) from
``packages/shared/src/ai/tools/lifecycle.ts``. All five share the same
``{ id }`` input schema and ``{ task }`` output shape; all are ``write``
permission with no retry override.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.tools.base import ToolContext, ToolSpec


class IdInput(BaseModel):
    """Shared ``{ id: string (min 1) }`` input schema (Zod ``IdSchema``)."""

    id: str = Field(min_length=1)


async def _complete(args: IdInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.complete_task(ctx.user_id, args.id)
    return {"task": task.model_dump()}


async def _uncomplete(args: IdInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.uncomplete_task(ctx.user_id, args.id)
    return {"task": task.model_dump()}


async def _archive(args: IdInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.archive_task(ctx.user_id, args.id)
    return {"task": task.model_dump()}


async def _restore(args: IdInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.restore_task(ctx.user_id, args.id)
    return {"task": task.model_dump()}


async def _duplicate(args: IdInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.duplicate_task(ctx.user_id, args.id)
    return {"task": task.model_dump()}


complete_task_spec = ToolSpec(
    name="complete_task",
    description="Mark a single task as completed (sets completedAt).",
    permission=ToolPermission.write,
    input_model=IdInput,
    output_model=None,
    examples=['complete_task({ id: "abc" })'],
    retry=None,
    execute=_complete,
)

uncomplete_task_spec = ToolSpec(
    name="uncomplete_task",
    description="Revert a completed task back to active (clears completedAt).",
    permission=ToolPermission.write,
    input_model=IdInput,
    output_model=None,
    examples=['uncomplete_task({ id: "abc" })'],
    retry=None,
    execute=_uncomplete,
)

archive_task_spec = ToolSpec(
    name="archive_task",
    description=(
        'Archive a single task (sets status "archived", archivedAt). Reversible via restore_task.'
    ),
    permission=ToolPermission.write,
    input_model=IdInput,
    output_model=None,
    examples=['archive_task({ id: "abc" })'],
    retry=None,
    execute=_archive,
)

restore_task_spec = ToolSpec(
    name="restore_task",
    description="Restore an archived task back to active.",
    permission=ToolPermission.write,
    input_model=IdInput,
    output_model=None,
    examples=['restore_task({ id: "abc" })'],
    retry=None,
    execute=_restore,
)

duplicate_task_spec = ToolSpec(
    name="duplicate_task",
    description=(
        'Create a copy of an existing task with title prefixed "Copy of". Returns the new task.'
    ),
    permission=ToolPermission.write,
    input_model=IdInput,
    output_model=None,
    examples=['duplicate_task({ id: "abc" })'],
    retry=None,
    execute=_duplicate,
)
