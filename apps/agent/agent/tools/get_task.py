"""Tool: get_task — fetch a single task by id.

Ported verbatim from ``packages/shared/src/ai/tools/get-task.ts``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.tools.base import ToolContext, ToolSpec


class GetTaskInput(BaseModel):
    id: str = Field(min_length=1)


async def _execute(args: GetTaskInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.get_task(ctx.user_id, args.id)
    return {"task": task.model_dump() if task else None}


get_task_spec = ToolSpec(
    name="get_task",
    description="Fetch a single task by its id.",
    permission=ToolPermission.read,
    input_model=GetTaskInput,
    output_model=None,
    examples=['get_task({ id: "abc123" })'],
    retry=None,
    execute=_execute,
)
