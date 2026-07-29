"""Tool: update_task — patch an existing task's fields.

Ported verbatim from ``packages/shared/src/ai/tools/update-task.ts``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, TaskStatus
from agent.tools.base import ToolContext, ToolSpec


class UpdateTaskInput(BaseModel):
    """Mirrors ``TaskUpdateInputSchema`` (TaskBase.partial().extend({ id }))."""

    id: str
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    notes: str | None = Field(default=None, max_length=5000)
    priority: Priority | None = None
    status: TaskStatus | None = None
    categoryId: str | None = None
    labels: list[str] | None = None
    dueDate: str | None = None
    reminderAt: str | None = None
    estimatedMinutes: int | None = Field(default=None, ge=0, le=100000)
    completedAt: str | None = None
    archivedAt: str | None = None
    order: int | None = None


async def _execute(args: UpdateTaskInput, ctx: ToolContext) -> dict[str, Any]:
    task = await ctx.service.update_task(ctx.user_id, args.model_dump(exclude_unset=True))
    return {"task": task.model_dump(), "updated": True}


update_task_spec = ToolSpec(
    name="update_task",
    description=(
        "Update fields on an existing task (title, description, notes, priority, "
        "status, categoryId, labels, dueDate, reminderAt, estimatedMinutes, order). "
        "Only provided fields are changed. Use to reschedule, reprioritise, "
        "recategorise, or relabel a single task."
    ),
    permission=ToolPermission.write,
    input_model=UpdateTaskInput,
    output_model=None,
    examples=[
        'update_task({ id: "abc", dueDate: "2026-08-01T17:00:00" })',
        'update_task({ id: "abc", priority: "urgent", labels: ["work","q3"] })',
    ],
    retry={"maxAttempts": 2, "backoffMs": 200},
    execute=_execute,
)
