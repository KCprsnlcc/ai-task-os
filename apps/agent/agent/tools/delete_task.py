"""Tool: delete_task — permanently delete a task (destructive).

Ported verbatim from ``packages/shared/src/ai/tools/delete-task.ts``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.tools.base import ToolContext, ToolSpec


class DeleteTaskInput(BaseModel):
    id: str = Field(min_length=1)


async def _execute(args: DeleteTaskInput, ctx: ToolContext) -> dict[str, Any]:
    await ctx.service.delete_task(ctx.user_id, args.id)
    return {"id": args.id, "deleted": True}


delete_task_spec = ToolSpec(
    name="delete_task",
    description=(
        "Permanently delete a single task by id. This is irreversible. Prefer "
        "archive_task for reversible removal. Requires confirmation unless the "
        "policy allows destructive ops."
    ),
    permission=ToolPermission.destructive,
    input_model=DeleteTaskInput,
    output_model=None,
    examples=['delete_task({ id: "abc" })'],
    retry={"maxAttempts": 1, "backoffMs": 0},
    execute=_execute,
)
