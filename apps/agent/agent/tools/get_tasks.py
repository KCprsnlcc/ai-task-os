"""Tool: get_tasks — list tasks with optional filtering and sorting.

Ported verbatim from ``packages/shared/src/ai/tools/get-tasks.ts``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, SortDirection, SortField, TaskStatus
from agent.task_service import TaskQuery
from agent.tools.base import ToolContext, ToolSpec


class GetTasksInput(BaseModel):
    """Mirrors the Zod ``InputSchema`` in get-tasks.ts."""

    status: TaskStatus | None = None
    priority: Priority | None = None
    categoryId: str | None = None
    labels: list[str] | None = None
    dueBefore: str | None = None
    dueAfter: str | None = None
    search: str | None = None
    sortField: SortField | None = None
    sortDirection: SortDirection | None = None
    limit: int | None = Field(default=None, ge=1, le=200)


async def _execute(args: GetTasksInput, ctx: ToolContext) -> dict[str, Any]:
    query: TaskQuery = {}
    if args.status is not None:
        query["status"] = args.status
    if args.priority is not None:
        query["priority"] = args.priority
    if args.categoryId is not None:
        query["categoryId"] = args.categoryId
    if args.labels is not None:
        query["labels"] = args.labels
    if args.dueBefore is not None:
        query["dueBefore"] = args.dueBefore
    if args.dueAfter is not None:
        query["dueAfter"] = args.dueAfter
    if args.search is not None:
        query["search"] = args.search
    if args.sortField is not None:
        query["sortField"] = args.sortField
    if args.sortDirection is not None:
        query["sortDirection"] = args.sortDirection
    if args.limit is not None:
        query["limit"] = args.limit
    tasks = await ctx.service.get_tasks(ctx.user_id, query)
    return {"tasks": [t.model_dump() for t in tasks], "count": len(tasks)}


get_tasks_spec = ToolSpec(
    name="get_tasks",
    description=(
        "List tasks with optional filters (status, priority, category, labels, "
        "due date range, full-text search) and sorting. Use this to answer "
        '"show me...", "what is due today", etc.'
    ),
    permission=ToolPermission.read,
    input_model=GetTasksInput,
    output_model=None,
    examples=[
        'get_tasks({ status: "active", sortField: "dueDate", sortDirection: "asc" })',
        'get_tasks({ priority: "urgent", search: "finance" })',
        'get_tasks({ dueBefore: "2026-07-29T23:59:59", status: "active" })',
    ],
    retry=None,
    execute=_execute,
)
