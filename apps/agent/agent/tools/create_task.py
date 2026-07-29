"""Tool: create_task — create a single task.

Ported verbatim (name, description, permission, retry, schema, execute) from
``packages/shared/src/ai/tools/create-task.ts``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, TaskStatus
from agent.tools.base import ToolContext, ToolSpec


class CreateTaskInput(BaseModel):
    """Mirrors ``TaskCreateInputSchema`` (Zod)."""

    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    notes: str | None = Field(default=None, max_length=5000)
    priority: Priority = Priority.medium
    status: TaskStatus = TaskStatus.active
    categoryId: str | None = None
    labels: list[str] = Field(default_factory=list)
    dueDate: str | None = None
    reminderAt: str | None = None
    estimatedMinutes: int | None = Field(default=None, ge=0, le=100000)
    order: int = 0


async def _execute(args: CreateTaskInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.create_task(ctx.user_id, args.model_dump())
    return {"task": task.model_dump(), "created": True}


create_task_spec = ToolSpec(
    name="create_task",
    description=(
        "Create a new task. Parse natural-language due dates into ISO 8601 "
        '(e.g. "tomorrow 3 PM" -> 2026-07-29T15:00:00). Use priority '
        '"urgent"|"high"|"medium"|"low".'
    ),
    permission=ToolPermission.write,
    input_model=CreateTaskInput,
    output_model=None,
    examples=[
        'create_task({ title: "Finish proposal", priority: "high", '
        'dueDate: "2026-07-29T15:00:00" })',
        'create_task({ title: "Morning routine", labels: ["personal"] })',
    ],
    retry={"maxAttempts": 2, "backoffMs": 200},
    execute=_execute,
)
