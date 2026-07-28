"""AI-oriented read/analysis tools: search_tasks, filter_tasks, sort_tasks,
summarize_tasks, schedule_tasks, suggest_priorities, estimate_duration.

Ported verbatim (names, descriptions, permissions, schemas, execute, and the
``scopeRange`` / ``compareTasks`` / ``nullableDateCmp`` / ``nextWeekday``
helpers) from ``packages/shared/src/ai/tools/analysis.ts``.

These are higher-level than the raw CRUD tools. They compose TaskService reads
and return structured, LLM-friendly summaries. They never mutate state (all
``read`` permission) — ``schedule_tasks`` proposes updates but delegates actual
writes back through ``update_task``.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from functools import cmp_to_key
from typing import Any

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, SortDirection, SortField, Task, TaskStatus
from agent.task_service import TaskQuery
from agent.tools.base import ToolContext, ToolSpec

# Mirrors PRIORITY_WEIGHT from packages/shared/src/constants.ts.
_PRIORITY_WEIGHT: dict[Priority, int] = {
    Priority.low: 1,
    Priority.medium: 2,
    Priority.high: 3,
    Priority.urgent: 4,
}


# ─── search_tasks ────────────────────────────────────────────────────────────


class SearchInput(BaseModel):
    query: str = Field(min_length=1)
    limit: int | None = Field(default=None, ge=1, le=100)


async def _search(args: SearchInput, ctx: ToolContext) -> dict[str, Any]:
    query: TaskQuery = {"search": args.query}
    if args.limit is not None:
        query["limit"] = args.limit
    tasks = await ctx.service.get_tasks(ctx.user_id, query)
    return {"tasks": [t.model_dump() for t in tasks], "count": len(tasks)}


search_tasks_spec = ToolSpec(
    name="search_tasks",
    description=(
        "Full-text search across task titles, descriptions, and notes. Use for "
        '"find my finance tasks", "show anything about the proposal".'
    ),
    permission=ToolPermission.read,
    input_model=SearchInput,
    output_model=None,
    examples=['search_tasks({ query: "proposal" })'],
    retry=None,
    execute=_search,
)


# ─── filter_tasks ────────────────────────────────────────────────────────────


class FilterInput(BaseModel):
    status: TaskStatus | None = None
    priority: Priority | None = None
    labels: list[str] | None = None
    categoryId: str | None = None
    dueBefore: str | None = None
    dueAfter: str | None = None


async def _filter(args: FilterInput, ctx: ToolContext) -> dict[str, Any]:
    query: TaskQuery = {}
    if args.status is not None:
        query["status"] = args.status
    if args.priority is not None:
        query["priority"] = args.priority
    if args.labels is not None:
        query["labels"] = args.labels
    if args.categoryId is not None:
        query["categoryId"] = args.categoryId
    if args.dueBefore is not None:
        query["dueBefore"] = args.dueBefore
    if args.dueAfter is not None:
        query["dueAfter"] = args.dueAfter
    tasks = await ctx.service.get_tasks(ctx.user_id, query)
    return {"tasks": [t.model_dump() for t in tasks], "count": len(tasks)}


filter_tasks_spec = ToolSpec(
    name="filter_tasks",
    description=(
        "Filter tasks by status, priority, labels, category, or due-date range. "
        "Returns matching tasks. Combine with sort_tasks for ordering."
    ),
    permission=ToolPermission.read,
    input_model=FilterInput,
    output_model=None,
    examples=['filter_tasks({ status: "active", priority: "urgent" })'],
    retry=None,
    execute=_filter,
)


# ─── sort_tasks ──────────────────────────────────────────────────────────────


class SortInput(BaseModel):
    ids: list[str] | None = Field(default=None, min_length=1)
    sortField: SortField
    sortDirection: SortDirection = SortDirection.asc


def _nullable_date_cmp(a: str | None, b: str | None) -> int:
    """Ported verbatim from analysis.ts ``nullableDateCmp``."""
    if not a and not b:
        return 0
    if not a:
        return 1  # no due date sorts last when ascending
    if not b:
        return -1
    return -1 if a < b else (1 if a > b else 0)


def _compare_tasks(a: Task, b: Task, field: SortField, direction: SortDirection) -> int:
    """Ported verbatim from analysis.ts ``compareTasks``."""
    cmp = 0
    if field == SortField.dueDate:
        cmp = _nullable_date_cmp(a.dueDate, b.dueDate)
    elif field == SortField.priority:
        cmp = _PRIORITY_WEIGHT.get(a.priority, 0) - _PRIORITY_WEIGHT.get(b.priority, 0)
    elif field == SortField.title:
        cmp = _locale_compare(a.title, b.title)
    elif field == SortField.createdAt:
        cmp = _locale_compare(a.createdAt, b.createdAt)
    elif field == SortField.updatedAt:
        cmp = _locale_compare(a.updatedAt, b.updatedAt)
    return -cmp if direction == SortDirection.desc else cmp


def _locale_compare(a: str, b: str) -> int:
    """Approximate JS ``String.localeCompare`` default ordering (casefold)."""
    la, lb = a.casefold(), b.casefold()
    return -1 if la < lb else (1 if la > lb else 0)


async def _sort(args: SortInput, ctx: ToolContext) -> dict[str, Any]:
    query: TaskQuery = {
        "sortField": args.sortField,
        "sortDirection": args.sortDirection,
        "limit": 500,
    }
    all_tasks = await ctx.service.get_tasks(ctx.user_id, query)
    if args.ids is not None:
        id_set = set(args.ids)
        tasks = [t for t in all_tasks if t.id in id_set]
    else:
        tasks = list(all_tasks)

    def _cmp(a: Task, b: Task) -> int:
        return _compare_tasks(a, b, args.sortField, args.sortDirection)

    tasks = sorted(tasks, key=cmp_to_key(_cmp))
    return {
        "tasks": [t.model_dump() for t in tasks],
        "sortField": args.sortField.value,
        "sortDirection": args.sortDirection.value,
    }


sort_tasks_spec = ToolSpec(
    name="sort_tasks",
    description=(
        "Return tasks sorted by dueDate, priority, title, createdAt, or "
        "updatedAt. Optionally restrict to a set of ids. Does not persist "
        "ordering."
    ),
    permission=ToolPermission.read,
    input_model=SortInput,
    output_model=None,
    examples=['sort_tasks({ sortField: "priority", sortDirection: "desc" })'],
    retry=None,
    execute=_sort,
)


# ─── summarize_tasks ─────────────────────────────────────────────────────────


class SummarizeInput(BaseModel):
    scope: str = "this_week"


def _scope_range(scope: str, now: datetime) -> dict[str, str]:
    """Ported verbatim from analysis.ts ``scopeRange``.

    Returns a dict with optional ``start`` / ``end`` ISO 8601 keys. An empty
    dict means "no range" (scope ``all``).
    """
    if scope == "all":
        return {}
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end_of_day = start_of_day.replace(hour=23, minute=59, second=59, microsecond=999000)
    if scope == "today":
        return {"start": start_of_day.isoformat(), "end": end_of_day.isoformat()}
    if scope == "overdue":
        return {"end": start_of_day.isoformat()}
    if scope == "this_week":
        # (now.getDay() + 6) % 7 → Monday=0. Python weekday() is already Monday=0.
        day = now.weekday()
        start = start_of_day - timedelta(days=day)
        end = (start + timedelta(days=6)).replace(hour=23, minute=59, second=59, microsecond=999000)
        return {"start": start.isoformat(), "end": end.isoformat()}
    if scope == "this_month":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        # Last day of month:
        if now.month == 12:
            next_month = now.replace(year=now.year + 1, month=1, day=1)
        else:
            next_month = now.replace(month=now.month + 1, day=1)
        end = next_month - timedelta(days=1)
        end = end.replace(hour=23, minute=59, second=59, microsecond=999000)
        return {"start": start.isoformat(), "end": end.isoformat()}
    return {}


async def _summarize(args: SummarizeInput, ctx: ToolContext) -> dict[str, Any]:
    scope = args.scope
    now = datetime.now(UTC)
    rng = _scope_range(scope, now)
    range_query: TaskQuery = {"limit": 500}
    if "start" in rng:
        range_query["dueAfter"] = rng["start"]
    if "end" in rng:
        range_query["dueBefore"] = rng["end"]
    tasks = await ctx.service.get_tasks(ctx.user_id, range_query)
    if scope == "overdue":
        all_active: list[Task] = tasks
    else:
        all_active = await ctx.service.get_tasks(
            ctx.user_id, {"status": TaskStatus.active, "limit": 500}
        )
    completed = sum(1 for t in tasks if t.status == TaskStatus.completed)
    active = sum(1 for t in tasks if t.status == TaskStatus.active)
    overdue = sum(
        1 for t in all_active if t.dueDate is not None and datetime.fromisoformat(t.dueDate) < now
    )
    by_priority: dict[str, int] = {
        Priority.urgent.value: 0,
        Priority.high.value: 0,
        Priority.medium.value: 0,
        Priority.low.value: 0,
    }
    for t in tasks:
        by_priority[t.priority.value] = by_priority.get(t.priority.value, 0) + 1
    try:
        analytics = (await ctx.service.get_analytics(ctx.user_id)).model_dump()
    except Exception:
        analytics = None
    summary = (
        f"For {scope}: {len(tasks)} tasks total, {active} active, "
        f"{completed} completed, {overdue} overdue. Priority breakdown — "
        f"urgent: {by_priority['urgent']}, high: {by_priority['high']}, "
        f"medium: {by_priority['medium']}, low: {by_priority['low']}."
    )
    return {
        "scope": scope,
        "total": len(tasks),
        "completed": completed,
        "active": active,
        "overdue": overdue,
        "byPriority": by_priority,
        "summary": summary,
        "analytics": analytics,
    }


summarize_tasks_spec = ToolSpec(
    name="summarize_tasks",
    description=(
        "Summarise tasks within a scope (today, this_week, this_month, all, "
        "overdue). Returns counts, completion breakdown, and a human-readable "
        "summary the assistant can present."
    ),
    permission=ToolPermission.read,
    input_model=SummarizeInput,
    output_model=None,
    examples=['summarize_tasks({ scope: "this_week" })'],
    retry=None,
    execute=_summarize,
)


# ─── schedule_tasks ──────────────────────────────────────────────────────────


class ScheduleInput(BaseModel):
    targetDate: str
    scope: str = "due_today"


async def _schedule(args: ScheduleInput, ctx: ToolContext) -> dict[str, Any]:
    now = datetime.now(UTC)
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end_of_day = start_of_day.replace(hour=23, minute=59, second=59, microsecond=999000)
    scope = args.scope
    query: TaskQuery = {"status": TaskStatus.active, "limit": 500}
    if scope == "all_active":
        pass
    elif scope == "overdue":
        query["dueBefore"] = start_of_day.isoformat()
    else:  # due_today
        query["dueAfter"] = start_of_day.isoformat()
        query["dueBefore"] = end_of_day.isoformat()
    tasks = await ctx.service.get_tasks(ctx.user_id, query)
    target = datetime.fromisoformat(args.targetDate)
    new_due = target.replace(hour=17, minute=0, second=0, microsecond=0).isoformat()
    proposed = [{"id": t.id, "title": t.title, "newDueDate": new_due} for t in tasks]
    return {
        "proposed": proposed,
        "message": (
            f"Proposed moving {len(proposed)} task(s) to {args.targetDate}. "
            "Call update_task for each to apply."
        ),
    }


schedule_tasks_spec = ToolSpec(
    name="schedule_tasks",
    description=(
        "Propose rescheduling a scope of tasks (due_today, overdue, all_active) "
        "onto a target date. Returns the proposed plan; the assistant should "
        "then call update_task for each to apply it. Does NOT mutate directly."
    ),
    permission=ToolPermission.read,
    input_model=ScheduleInput,
    output_model=None,
    examples=['schedule_tasks({ scope: "due_today", targetDate: "2026-08-01" })'],
    retry=None,
    execute=_schedule,
)


# ─── suggest_priorities ──────────────────────────────────────────────────────


class SuggestInput(BaseModel):
    limit: int = Field(default=10, ge=1, le=50)


async def _suggest_priorities(args: SuggestInput, ctx: ToolContext) -> dict[str, Any]:
    query: TaskQuery = {
        "status": TaskStatus.active,
        "sortField": SortField.dueDate,
        "sortDirection": SortDirection.asc,
        "limit": args.limit,
    }
    tasks = await ctx.service.get_tasks(ctx.user_id, query)
    now_ms = datetime.now(UTC).timestamp() * 1000
    suggestions: list[dict[str, Any]] = []
    for t in tasks:
        due_ms = datetime.fromisoformat(t.dueDate).timestamp() * 1000 if t.dueDate else None
        suggested: Priority = t.priority
        reason = "No due date; priority unchanged."
        if due_ms is not None:
            hours_left = (due_ms - now_ms) / 3_600_000
            if hours_left < 0:
                suggested = Priority.urgent
                reason = "Overdue; suggest urgent."
            elif hours_left < 24:
                suggested = Priority.high
                reason = "Due within 24h; suggest high."
            elif hours_left < 72:
                suggested = Priority.medium
                reason = "Due within 3 days; suggest medium."
            else:
                suggested = Priority.low
                reason = "Due later; suggest low."
        suggestions.append(
            {
                "id": t.id,
                "title": t.title,
                "currentPriority": t.priority.value,
                "suggestedPriority": suggested.value,
                "reason": reason,
            }
        )
    return {"suggestions": suggestions}


suggest_priorities_spec = ToolSpec(
    name="suggest_priorities",
    description=(
        "Suggest priority changes for active tasks based on due-date urgency. "
        "Returns suggestions only; the assistant calls update_task/"
        "bulk_change_priority to apply."
    ),
    permission=ToolPermission.read,
    input_model=SuggestInput,
    output_model=None,
    examples=["suggest_priorities({ limit: 10 })"],
    retry=None,
    execute=_suggest_priorities,
)


# ─── estimate_duration ───────────────────────────────────────────────────────


class EstimateInput(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=100)


async def _estimate_duration(args: EstimateInput, ctx: ToolContext) -> dict[str, Any]:
    all_tasks = await ctx.service.get_tasks(ctx.user_id, {"limit": 500})
    id_set = set(args.ids)
    tasks = [t for t in all_tasks if t.id in id_set]
    estimates = [
        {"id": t.id, "title": t.title, "estimatedMinutes": t.estimatedMinutes} for t in tasks
    ]
    total_minutes = sum(t.estimatedMinutes or 0 for t in tasks)
    return {
        "estimates": estimates,
        "totalMinutes": total_minutes,
        "totalHours": round((total_minutes / 60) * 100) / 100,
    }


estimate_duration_spec = ToolSpec(
    name="estimate_duration",
    description=(
        "Sum estimated minutes across tasks. Returns per-task estimates and "
        'totals. Use to answer "how long will my day take".'
    ),
    permission=ToolPermission.read,
    input_model=EstimateInput,
    output_model=None,
    examples=['estimate_duration({ ids: ["a","b"] })'],
    retry=None,
    execute=_estimate_duration,
)
