"""TaskService — the persistence/business-logic boundary, Python port.

Protocol mirrors packages/shared/src/ai/types.ts:TaskService. SupabaseTaskService
uses supabase-py with the service-role key (bypasses RLS, scopes by userId
explicitly), exactly as the TS edge-function admin client does.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Protocol, TypedDict, cast, runtime_checkable

from agent.schemas.domain import (
    ActivityLog,
    Analytics,
    Category,
    Conversation,
    ExecutionLog,
    Label,
    Message,
    Notification,
    NotificationKind,
    Priority,
    SortDirection,
    SortField,
    Task,
    TaskCreateInput,
    TaskStatus,
    TaskUpdateInput,
    ToolCall,
    UserPreferences,
)


class TaskQuery(TypedDict, total=False):
    """Query/filter parameters for getTasks, mirroring the TS TaskQuery."""

    status: TaskStatus
    priority: Priority
    categoryId: str | None
    labels: list[str]
    dueBefore: str
    dueAfter: str
    search: str
    sortField: SortField
    sortDirection: SortDirection
    limit: int


@runtime_checkable
class TaskService(Protocol):
    """The persistence + business-logic boundary for tasks and related entities.

    Every method is scoped to a ``userId`` so the harness cannot leak data across
    users. Implementations are expected to enforce RLS / auth on their own side.
    """

    # ─── Tasks ──────────────────────────────────────────────────────────────
    async def create_task(self, userId: str, input: TaskCreateInput | dict[str, Any]) -> Task: ...
    async def get_task(self, userId: str, id: str) -> Task | None: ...
    async def get_tasks(self, userId: str, query: TaskQuery | None = None) -> list[Task]: ...
    async def update_task(self, userId: str, input: TaskUpdateInput | dict[str, Any]) -> Task: ...
    async def delete_task(self, userId: str, id: str) -> None: ...
    async def complete_task(self, userId: str, id: str) -> Task: ...
    async def uncomplete_task(self, userId: str, id: str) -> Task: ...
    async def archive_task(self, userId: str, id: str) -> Task: ...
    async def restore_task(self, userId: str, id: str) -> Task: ...
    async def duplicate_task(self, userId: str, id: str) -> Task: ...

    # ─── Bulk ───────────────────────────────────────────────────────────────
    async def bulk_complete(self, userId: str, ids: list[str]) -> dict[str, int]: ...
    async def bulk_delete(self, userId: str, ids: list[str]) -> dict[str, int]: ...
    async def bulk_archive(self, userId: str, ids: list[str]) -> dict[str, int]: ...
    async def bulk_assign_labels(
        self, userId: str, ids: list[str], labels: list[str]
    ) -> dict[str, int]: ...
    async def bulk_change_category(
        self, userId: str, ids: list[str], categoryId: str | None
    ) -> dict[str, int]: ...
    async def bulk_change_priority(
        self, userId: str, ids: list[str], priority: Priority
    ) -> dict[str, int]: ...

    # ─── Categories & labels ─────────────────────────────────────────────────
    async def list_categories(self, userId: str) -> list[Category]: ...
    async def list_labels(self, userId: str) -> list[Label]: ...
    async def create_category(self, userId: str, input: dict[str, Any]) -> Category: ...
    async def update_category(self, userId: str, id: str, patch: dict[str, Any]) -> Category: ...
    async def delete_category(self, userId: str, id: str) -> None: ...
    async def create_label(self, userId: str, input: dict[str, Any]) -> Label: ...
    async def update_label(self, userId: str, id: str, patch: dict[str, Any]) -> Label: ...
    async def delete_label(self, userId: str, id: str) -> None: ...

    # ─── Analytics ───────────────────────────────────────────────────────────
    async def get_analytics(self, userId: str) -> Analytics: ...

    # ─── Conversations & messages ────────────────────────────────────────────
    async def create_conversation(
        self, userId: str, title: str = "New conversation"
    ) -> Conversation: ...
    async def list_conversations(self, userId: str) -> list[Conversation]: ...
    async def get_conversation(self, userId: str, id: str) -> Conversation | None: ...
    async def update_conversation(
        self, userId: str, id: str, patch: dict[str, Any]
    ) -> Conversation: ...
    async def delete_conversation(self, userId: str, id: str) -> None: ...
    async def list_messages(self, userId: str, conversationId: str) -> list[Message]: ...
    async def append_message(self, userId: str, msg: dict[str, Any]) -> Message: ...

    # ─── Observability persistence (best-effort) ─────────────────────────────
    async def record_tool_call(self, userId: str, call: dict[str, Any]) -> ToolCall: ...
    async def record_execution_log(self, userId: str, log: dict[str, Any]) -> ExecutionLog: ...

    # ─── Notifications ───────────────────────────────────────────────────────
    async def list_notifications(self, userId: str) -> list[Notification]: ...
    async def create_notification(self, userId: str, input: dict[str, Any]) -> Notification: ...
    async def mark_notification_read(self, userId: str, id: str, read: bool) -> Notification: ...
    async def delete_notification(self, userId: str, id: str) -> None: ...

    # ─── Activity logs ───────────────────────────────────────────────────────
    async def log_activity(self, userId: str, input: dict[str, Any]) -> ActivityLog: ...
    async def list_activity_logs(self, userId: str, limit: int = 50) -> list[ActivityLog]: ...

    # ─── Execution observability (reads) ─────────────────────────────────────
    async def list_execution_logs(self, userId: str, limit: int = 50) -> list[ExecutionLog]: ...
    async def list_tool_calls(self, userId: str, limit: int = 50) -> list[ToolCall]: ...

    # ─── Preferences ─────────────────────────────────────────────────────────
    async def get_preferences(self, userId: str) -> UserPreferences: ...
    async def update_preferences(self, userId: str, patch: dict[str, Any]) -> UserPreferences: ...


# ─── Row mappers (snake_case DB row → camelCase domain model) ─────────────────


def _to_task(row: dict[str, Any], labels: list[str] | None = None) -> Task:
    """Map a Supabase ``tasks`` row (snake_case) to a Task domain model."""
    return Task(
        id=row["id"],
        userId=row["user_id"],
        title=row["title"],
        description=row.get("description"),
        notes=row.get("notes"),
        priority=Priority(row.get("priority", "medium")),
        status=TaskStatus(row.get("status", "active")),
        categoryId=row.get("category_id"),
        labels=labels if labels is not None else [],
        dueDate=row.get("due_date"),
        reminderAt=row.get("reminder_at"),
        estimatedMinutes=row.get("estimated_minutes"),
        completedAt=row.get("completed_at"),
        archivedAt=row.get("archived_at"),
        order=row.get("order", 0),
        createdAt=row["created_at"],
        updatedAt=row["updated_at"],
    )


def _to_category(row: dict[str, Any]) -> Category:
    return Category(
        id=row["id"],
        userId=row["user_id"],
        name=row["name"],
        color=row.get("color"),
        createdAt=row["created_at"],
        updatedAt=row["updated_at"],
    )


def _to_label(row: dict[str, Any]) -> Label:
    return Label(
        id=row["id"],
        userId=row["user_id"],
        name=row["name"],
        color=row.get("color"),
        createdAt=row["created_at"],
    )


def _to_conversation(row: dict[str, Any]) -> Conversation:
    return Conversation(
        id=row["id"],
        userId=row["user_id"],
        title=row.get("title", "New conversation"),
        pinned=bool(row.get("pinned", False)),
        createdAt=row["created_at"],
        updatedAt=row["updated_at"],
    )


def _to_message(row: dict[str, Any]) -> Message:
    from agent.schemas.domain import MessageRole

    return Message(
        id=row["id"],
        conversationId=row["conversation_id"],
        role=MessageRole(row["role"]),
        content=row["content"],
        toolCalls=row.get("tool_call_ids", []) or [],
        createdAt=row["created_at"],
    )


def _to_notification(row: dict[str, Any]) -> Notification:
    return Notification(
        id=row["id"],
        userId=row["user_id"],
        kind=NotificationKind(row["kind"]),
        title=row["title"],
        body=row.get("body"),
        read=bool(row.get("read", False)),
        createdAt=row["created_at"],
    )


def _to_activity_log(row: dict[str, Any]) -> ActivityLog:
    return ActivityLog(
        id=row["id"],
        userId=row["user_id"],
        action=row["action"],
        entityType=row.get("entity_type"),
        entityId=row.get("entity_id"),
        metadata=row.get("metadata"),
        createdAt=row["created_at"],
    )


def _to_tool_call(row: dict[str, Any]) -> ToolCall:
    from agent.schemas.domain import ToolCallStatus

    return ToolCall(
        id=row["id"],
        conversationId=row.get("conversation_id"),
        messageId=row.get("message_id"),
        toolName=row["tool_name"],
        arguments=row.get("arguments", {}) or {},
        result=row.get("result"),
        status=ToolCallStatus(row["status"]),
        error=row.get("error"),
        correlationId=row["correlation_id"],
        startedAt=row["started_at"],
        finishedAt=row.get("finished_at"),
        durationMs=row.get("duration_ms"),
        retryCount=row.get("retry_count", 0),
    )


def _to_execution_log(row: dict[str, Any]) -> ExecutionLog:
    return ExecutionLog(
        id=row["id"],
        correlationId=row["correlation_id"],
        userId=row.get("user_id"),
        timestamp=row["timestamp"],
        latencyMs=row["latency_ms"],
        model=row["model"],
        promptTokenCount=row.get("prompt_token_count"),
        completionTokenCount=row.get("completion_token_count"),
        totalTokenCount=row.get("total_token_count"),
        estimatedCostUsd=row.get("estimated_cost_usd"),
        selectedTool=row.get("selected_tool"),
        arguments=row.get("arguments"),
        result=row.get("result"),
        error=row.get("error"),
        retryCount=row.get("retry_count", 0),
    )


def _to_preferences(row: dict[str, Any], userId: str) -> UserPreferences:
    from agent.schemas.domain import Theme

    return UserPreferences(
        userId=userId,
        theme=Theme(row.get("theme", "system")),
        defaultPriority=Priority(row.get("default_priority", "medium")),
        defaultView=row.get("default_view", "today"),
        aiModel=row.get("ai_model", "openai/gpt-4o-mini"),
        streamingEnabled=bool(row.get("streaming_enabled", True)),
        notificationsEnabled=bool(row.get("notifications_enabled", True)),
        keyboardShortcutsEnabled=bool(row.get("keyboard_shortcuts_enabled", True)),
    )


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _compute_streak(tasks: list[Task]) -> int:
    days: set[str] = set()
    for t in tasks:
        if t.completedAt:
            days.add(t.completedAt[:10])
    streak = 0
    cursor = datetime.now(UTC)
    while True:
        key = cursor.date().isoformat()
        if key in days:
            streak += 1
            from datetime import timedelta

            cursor = cursor - timedelta(days=1)
        else:
            break
    return streak


# ─── SupabaseTaskService ──────────────────────────────────────────────────────


class SupabaseTaskService:
    """Concrete ``TaskService`` backed by Supabase (Postgres).

    Uses the service-role admin client (bypasses RLS) and scopes every query by
    ``userId`` explicitly. Row → domain mapping normalises snake_case columns to
    the camelCase domain models. Labels are stored via the ``task_labels`` join
    table and hydrated into the task's ``labels`` string array.
    """

    def __init__(self, admin: Any) -> None:
        """Initialise with a supabase-py client (service-role admin)."""
        self._admin = admin

    # ─── Tasks ──────────────────────────────────────────────────────────────

    async def create_task(self, userId: str, input: TaskCreateInput | dict[str, Any]) -> Task:
        if isinstance(input, dict):
            input = TaskCreateInput(**input)
        payload = {
            "user_id": userId,
            "title": input.title,
            "description": input.description,
            "notes": input.notes,
            "priority": input.priority.value,
            "status": input.status.value,
            "category_id": input.categoryId,
            "due_date": input.dueDate,
            "reminder_at": input.reminderAt,
            "estimated_minutes": input.estimatedMinutes,
            "order": input.order,
        }
        res = self._admin.table("tasks").insert(payload).select("*").single().execute()
        self._raise_if_error(res)
        task = _to_task(cast(dict[str, Any], res.data))
        if input.labels:
            await self._sync_labels(userId, task.id, input.labels)
            task.labels = list(input.labels)
        return task

    async def get_task(self, userId: str, id: str) -> Task | None:
        res = (
            self._admin.table("tasks")
            .select("*")
            .eq("id", id)
            .eq("user_id", userId)
            .maybe_single()
            .execute()
        )
        if not res.data:
            return None
        task = _to_task(cast(dict[str, Any], res.data))
        label_map = await self._hydrate_labels(userId, [task.id])
        task.labels = label_map.get(task.id, [])
        return task

    async def get_tasks(self, userId: str, query: TaskQuery | None = None) -> list[Task]:
        q = self._admin.table("tasks").select("*").eq("user_id", userId)
        if query:
            if query.get("status") is not None:
                q = q.eq("status", query["status"].value)
            if query.get("priority") is not None:
                q = q.eq("priority", query["priority"].value)
            if query.get("categoryId") is not None:
                q = q.eq("category_id", query["categoryId"])
            if query.get("dueBefore") is not None:
                q = q.lte("due_date", query["dueBefore"])
            if query.get("dueAfter") is not None:
                q = q.gte("due_date", query["dueAfter"])
            if query.get("search") is not None:
                s = query["search"]
                q = q.or_(f"title.ilike.%{s}%,description.ilike.%{s}%,notes.ilike.%{s}%")
            sort_field = query.get("sortField", SortField.createdAt)
            col = {
                SortField.dueDate: "due_date",
                SortField.createdAt: "created_at",
                SortField.updatedAt: "updated_at",
                SortField.priority: "priority",
                SortField.title: "title",
            }[sort_field]
            ascending = query.get("sortDirection", SortDirection.asc) != SortDirection.desc
            q = q.order(col, desc=not ascending)
            if query.get("limit") is not None:
                q = q.limit(query["limit"])
        res = q.execute()
        self._raise_if_error(res)
        rows = cast(list[dict[str, Any]], res.data or [])
        tasks = [_to_task(r) for r in rows]
        if tasks:
            label_map = await self._hydrate_labels(userId, [t.id for t in tasks])
            for t in tasks:
                t.labels = label_map.get(t.id, [])
        if query and query.get("labels"):
            wanted = query["labels"]
            tasks = [t for t in tasks if all(lab in t.labels for lab in wanted)]
        return tasks

    async def update_task(self, userId: str, input: TaskUpdateInput | dict[str, Any]) -> Task:
        if isinstance(input, dict):
            input = TaskUpdateInput(**input)
        update: dict[str, Any] = {"updated_at": _now_iso()}
        if input.title is not None:
            update["title"] = input.title
        if input.description is not None:
            update["description"] = input.description
        if input.notes is not None:
            update["notes"] = input.notes
        if input.priority is not None:
            update["priority"] = input.priority.value
        if input.status is not None:
            update["status"] = input.status.value
        if input.categoryId is not None:
            update["category_id"] = input.categoryId
        if input.dueDate is not None:
            update["due_date"] = input.dueDate
        if input.reminderAt is not None:
            update["reminder_at"] = input.reminderAt
        if input.estimatedMinutes is not None:
            update["estimated_minutes"] = input.estimatedMinutes
        if input.completedAt is not None:
            update["completed_at"] = input.completedAt
        if input.archivedAt is not None:
            update["archived_at"] = input.archivedAt
        if input.order is not None:
            update["order"] = input.order
        res = (
            self._admin.table("tasks")
            .update(update)
            .eq("id", input.id)
            .eq("user_id", userId)
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        task = _to_task(cast(dict[str, Any], res.data))
        if input.labels is not None:
            await self._sync_labels(userId, task.id, input.labels)
            task.labels = list(input.labels)
        return task

    async def delete_task(self, userId: str, id: str) -> None:
        res = self._admin.table("tasks").delete().eq("id", id).eq("user_id", userId).execute()
        self._raise_if_error(res)

    async def complete_task(self, userId: str, id: str) -> Task:
        return await self.update_task(
            userId,
            TaskUpdateInput(
                id=id,
                status=TaskStatus.completed,
                completedAt=_now_iso(),
                archivedAt=None,
            ),
        )

    async def uncomplete_task(self, userId: str, id: str) -> Task:
        return await self.update_task(
            userId, TaskUpdateInput(id=id, status=TaskStatus.active, completedAt=None)
        )

    async def archive_task(self, userId: str, id: str) -> Task:
        return await self.update_task(
            userId,
            TaskUpdateInput(id=id, status=TaskStatus.archived, archivedAt=_now_iso()),
        )

    async def restore_task(self, userId: str, id: str) -> Task:
        return await self.update_task(
            userId, TaskUpdateInput(id=id, status=TaskStatus.active, archivedAt=None)
        )

    async def duplicate_task(self, userId: str, id: str) -> Task:
        existing = await self.get_task(userId, id)
        if not existing:
            raise TaskNotFoundError(f"Task not found: {id}")
        return await self.create_task(
            userId,
            TaskCreateInput(
                title=f"Copy of {existing.title}",
                description=existing.description,
                notes=existing.notes,
                priority=existing.priority,
                status=existing.status,
                categoryId=existing.categoryId,
                labels=existing.labels,
                dueDate=existing.dueDate,
                reminderAt=existing.reminderAt,
                estimatedMinutes=existing.estimatedMinutes,
                order=existing.order,
            ),
        )

    # ─── Bulk ───────────────────────────────────────────────────────────────

    async def bulk_complete(self, userId: str, ids: list[str]) -> dict[str, int]:
        res = (
            self._admin.table("tasks")
            .update(
                {
                    "status": TaskStatus.completed.value,
                    "completed_at": _now_iso(),
                    "updated_at": _now_iso(),
                }
            )
            .in_("id", ids)
            .eq("user_id", userId)
            .eq("status", TaskStatus.active.value)
            .select("id")
            .execute()
        )
        self._raise_if_error(res)
        return {"updated": len(res.data or [])}

    async def bulk_delete(self, userId: str, ids: list[str]) -> dict[str, int]:
        res = (
            self._admin.table("tasks")
            .delete()
            .in_("id", ids)
            .eq("user_id", userId)
            .select("id")
            .execute()
        )
        self._raise_if_error(res)
        return {"deleted": len(res.data or [])}

    async def bulk_archive(self, userId: str, ids: list[str]) -> dict[str, int]:
        res = (
            self._admin.table("tasks")
            .update(
                {
                    "status": TaskStatus.archived.value,
                    "archived_at": _now_iso(),
                    "updated_at": _now_iso(),
                }
            )
            .in_("id", ids)
            .eq("user_id", userId)
            .neq("status", TaskStatus.archived.value)
            .select("id")
            .execute()
        )
        self._raise_if_error(res)
        return {"updated": len(res.data or [])}

    async def bulk_assign_labels(
        self, userId: str, ids: list[str], labels: list[str]
    ) -> dict[str, int]:
        for tid in ids:
            t = await self.get_task(userId, tid)
            if not t:
                continue
            merged = list(dict.fromkeys([*t.labels, *labels]))
            await self._sync_labels(userId, tid, merged)
        return {"updated": len(ids)}

    async def bulk_change_category(
        self, userId: str, ids: list[str], categoryId: str | None
    ) -> dict[str, int]:
        res = (
            self._admin.table("tasks")
            .update({"category_id": categoryId, "updated_at": _now_iso()})
            .in_("id", ids)
            .eq("user_id", userId)
            .select("id")
            .execute()
        )
        self._raise_if_error(res)
        return {"updated": len(res.data or [])}

    async def bulk_change_priority(
        self, userId: str, ids: list[str], priority: Priority
    ) -> dict[str, int]:
        res = (
            self._admin.table("tasks")
            .update({"priority": priority.value, "updated_at": _now_iso()})
            .in_("id", ids)
            .eq("user_id", userId)
            .select("id")
            .execute()
        )
        self._raise_if_error(res)
        return {"updated": len(res.data or [])}

    # ─── Categories & labels ─────────────────────────────────────────────────

    async def list_categories(self, userId: str) -> list[Category]:
        res = (
            self._admin.table("categories")
            .select("*")
            .eq("user_id", userId)
            .order("name")
            .execute()
        )
        self._raise_if_error(res)
        return [_to_category(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def list_labels(self, userId: str) -> list[Label]:
        res = self._admin.table("labels").select("*").eq("user_id", userId).order("name").execute()
        self._raise_if_error(res)
        return [_to_label(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def create_category(self, userId: str, input: dict[str, Any]) -> Category:
        res = (
            self._admin.table("categories")
            .insert({"user_id": userId, "name": input["name"], "color": input.get("color")})
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_category(cast(dict[str, Any], res.data))

    async def update_category(self, userId: str, id: str, patch: dict[str, Any]) -> Category:
        update: dict[str, Any] = {"updated_at": _now_iso()}
        if "name" in patch:
            update["name"] = patch["name"]
        if "color" in patch:
            update["color"] = patch["color"]
        res = (
            self._admin.table("categories")
            .update(update)
            .eq("id", id)
            .eq("user_id", userId)
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_category(cast(dict[str, Any], res.data))

    async def delete_category(self, userId: str, id: str) -> None:
        res = self._admin.table("categories").delete().eq("id", id).eq("user_id", userId).execute()
        self._raise_if_error(res)

    async def create_label(self, userId: str, input: dict[str, Any]) -> Label:
        res = (
            self._admin.table("labels")
            .insert({"user_id": userId, "name": input["name"], "color": input.get("color")})
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_label(cast(dict[str, Any], res.data))

    async def update_label(self, userId: str, id: str, patch: dict[str, Any]) -> Label:
        # NOTE: The labels table has no updated_at column (unlike categories),
        # so we intentionally do NOT set updated_at here. This matches the TS
        # SupabaseTaskService.updateLabel and the in-memory stub, both of which
        # omit updatedAt for labels (the Label domain model has no updatedAt).
        update: dict[str, Any] = {}
        if "name" in patch:
            update["name"] = patch["name"]
        if "color" in patch:
            update["color"] = patch["color"]
        res = (
            self._admin.table("labels")
            .update(update)
            .eq("id", id)
            .eq("user_id", userId)
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_label(cast(dict[str, Any], res.data))

    async def delete_label(self, userId: str, id: str) -> None:
        res = self._admin.table("labels").delete().eq("id", id).eq("user_id", userId).execute()
        self._raise_if_error(res)

    # ─── Analytics ───────────────────────────────────────────────────────────

    async def get_analytics(self, userId: str) -> Analytics:
        tasks = await self.get_tasks(userId, TaskQuery(limit=1000))
        now = datetime.now(UTC)
        start_today = now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        # Python weekday() returns 0=Monday, matching the TS expression
        # ((now.getDay() + 6) % 7) which converts JS getDay() (0=Sunday) to
        # Monday=0. The % 7 is a no-op since weekday() is already 0-6.
        start_week = start_today - (((now.weekday()) % 7) * 86_400)
        start_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp()

        def _ts(s: str) -> float:
            return datetime.fromisoformat(s).timestamp()

        completed_today = sum(
            1 for t in tasks if t.completedAt and _ts(t.completedAt) >= start_today
        )
        completed_this_week = sum(
            1 for t in tasks if t.completedAt and _ts(t.completedAt) >= start_week
        )
        completed_this_month = sum(
            1 for t in tasks if t.completedAt and _ts(t.completedAt) >= start_month
        )
        active = sum(1 for t in tasks if t.status == TaskStatus.active)
        overdue = sum(
            1
            for t in tasks
            if t.status == TaskStatus.active and t.dueDate and _ts(t.dueDate) < now.timestamp()
        )
        productivity = min(
            100, round((completed_this_week / max(1, active + completed_this_week)) * 100)
        )
        completion_times = [
            (_ts(t.completedAt) - _ts(t.createdAt)) / 60 for t in tasks if t.completedAt
        ]
        avg_completion = sum(completion_times) / len(completion_times) if completion_times else 0
        return Analytics(
            completedToday=completed_today,
            completedThisWeek=completed_this_week,
            completedThisMonth=completed_this_month,
            productivityScore=productivity,
            streakDays=_compute_streak(tasks),
            averageCompletionMinutes=avg_completion,
            totalActive=active,
            totalOverdue=overdue,
        )

    # ─── Conversations & messages ────────────────────────────────────────────

    async def create_conversation(
        self, userId: str, title: str = "New conversation"
    ) -> Conversation:
        res = (
            self._admin.table("conversations")
            .insert({"user_id": userId, "title": title})
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_conversation(cast(dict[str, Any], res.data))

    async def list_conversations(self, userId: str) -> list[Conversation]:
        res = (
            self._admin.table("conversations")
            .select("*")
            .eq("user_id", userId)
            .order("updated_at", desc=True)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_conversation(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def get_conversation(self, userId: str, id: str) -> Conversation | None:
        res = (
            self._admin.table("conversations")
            .select("*")
            .eq("id", id)
            .eq("user_id", userId)
            .maybe_single()
            .execute()
        )
        if not res.data:
            return None
        return _to_conversation(cast(dict[str, Any], res.data))

    async def update_conversation(
        self, userId: str, id: str, patch: dict[str, Any]
    ) -> Conversation:
        update: dict[str, Any] = {"updated_at": _now_iso()}
        if "title" in patch:
            update["title"] = patch["title"]
        if "pinned" in patch:
            update["pinned"] = patch["pinned"]
        res = (
            self._admin.table("conversations")
            .update(update)
            .eq("id", id)
            .eq("user_id", userId)
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_conversation(cast(dict[str, Any], res.data))

    async def delete_conversation(self, userId: str, id: str) -> None:
        res = (
            self._admin.table("conversations").delete().eq("id", id).eq("user_id", userId).execute()
        )
        self._raise_if_error(res)

    async def list_messages(self, userId: str, conversationId: str) -> list[Message]:
        res = (
            self._admin.table("messages")
            .select("*")
            .eq("conversation_id", conversationId)
            .eq("user_id", userId)
            .order("created_at", desc=False)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_message(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def append_message(self, userId: str, msg: dict[str, Any]) -> Message:
        res = (
            self._admin.table("messages")
            .insert(
                {
                    "conversation_id": msg["conversationId"],
                    "user_id": userId,
                    "role": msg["role"],
                    "content": msg["content"],
                    "tool_call_ids": msg.get("toolCalls", []),
                }
            )
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_message(cast(dict[str, Any], res.data))

    # ─── Observability ───────────────────────────────────────────────────────

    async def record_tool_call(self, userId: str, call: dict[str, Any]) -> ToolCall:
        res = (
            self._admin.table("tool_calls")
            .insert(
                {
                    "user_id": userId,
                    "conversation_id": call.get("conversationId"),
                    "message_id": call.get("messageId"),
                    "tool_name": call["toolName"],
                    "arguments": call.get("arguments", {}),
                    "result": call.get("result"),
                    "status": call["status"],
                    "error": call.get("error"),
                    "correlation_id": call["correlationId"],
                    "started_at": call["startedAt"],
                    "finished_at": call.get("finishedAt"),
                    "duration_ms": call.get("durationMs"),
                    "retry_count": call.get("retryCount", 0),
                }
            )
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_tool_call(cast(dict[str, Any], res.data))

    async def record_execution_log(self, userId: str, log: dict[str, Any]) -> ExecutionLog:
        res = (
            self._admin.table("execution_logs")
            .insert(
                {
                    "user_id": userId,
                    "correlation_id": log["correlationId"],
                    "timestamp": log["timestamp"],
                    "latency_ms": log["latencyMs"],
                    "model": log["model"],
                    "prompt_token_count": log.get("promptTokenCount"),
                    "completion_token_count": log.get("completionTokenCount"),
                    "total_token_count": log.get("totalTokenCount"),
                    "estimated_cost_usd": log.get("estimatedCostUsd"),
                    "selected_tool": log.get("selectedTool"),
                    "arguments": log.get("arguments"),
                    "result": log.get("result"),
                    "error": log.get("error"),
                    "retry_count": log.get("retryCount", 0),
                }
            )
            .execute()
        )
        self._raise_if_error(res)
        log_id = f"log_{int(datetime.now(UTC).timestamp() * 1000)}"
        return ExecutionLog(**{**log, "id": log_id})

    # ─── Notifications ───────────────────────────────────────────────────────

    async def list_notifications(self, userId: str) -> list[Notification]:
        res = (
            self._admin.table("notifications")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", desc=True)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_notification(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def create_notification(self, userId: str, input: dict[str, Any]) -> Notification:
        res = (
            self._admin.table("notifications")
            .insert(
                {
                    "user_id": userId,
                    "kind": input["kind"],
                    "title": input["title"],
                    "body": input.get("body"),
                    "read": False,
                }
            )
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_notification(cast(dict[str, Any], res.data))

    async def mark_notification_read(self, userId: str, id: str, read: bool) -> Notification:
        res = (
            self._admin.table("notifications")
            .update({"read": read})
            .eq("id", id)
            .eq("user_id", userId)
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_notification(cast(dict[str, Any], res.data))

    async def delete_notification(self, userId: str, id: str) -> None:
        res = (
            self._admin.table("notifications").delete().eq("id", id).eq("user_id", userId).execute()
        )
        self._raise_if_error(res)

    # ─── Activity logs ───────────────────────────────────────────────────────

    async def log_activity(self, userId: str, input: dict[str, Any]) -> ActivityLog:
        res = (
            self._admin.table("activity_logs")
            .insert(
                {
                    "user_id": userId,
                    "action": input["action"],
                    "entity_type": input.get("entityType"),
                    "entity_id": input.get("entityId"),
                    "metadata": input.get("metadata"),
                }
            )
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_activity_log(cast(dict[str, Any], res.data))

    async def list_activity_logs(self, userId: str, limit: int = 50) -> list[ActivityLog]:
        res = (
            self._admin.table("activity_logs")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_activity_log(r) for r in cast(list[dict[str, Any]], res.data or [])]

    # ─── Execution observability (reads) ─────────────────────────────────────

    async def list_execution_logs(self, userId: str, limit: int = 50) -> list[ExecutionLog]:
        res = (
            self._admin.table("execution_logs")
            .select("*")
            .eq("user_id", userId)
            .order("timestamp", desc=True)
            .limit(limit)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_execution_log(r) for r in cast(list[dict[str, Any]], res.data or [])]

    async def list_tool_calls(self, userId: str, limit: int = 50) -> list[ToolCall]:
        res = (
            self._admin.table("tool_calls")
            .select("*")
            .eq("user_id", userId)
            .order("started_at", desc=True)
            .limit(limit)
            .execute()
        )
        self._raise_if_error(res)
        return [_to_tool_call(r) for r in cast(list[dict[str, Any]], res.data or [])]

    # ─── Preferences ─────────────────────────────────────────────────────────

    async def get_preferences(self, userId: str) -> UserPreferences:
        res = (
            self._admin.table("user_preferences")
            .select("*")
            .eq("user_id", userId)
            .maybe_single()
            .execute()
        )
        if res.data:
            return _to_preferences(cast(dict[str, Any], res.data), userId)
        # Lazy-create defaults.
        self._admin.table("user_preferences").insert({"user_id": userId}).execute()
        return UserPreferences(userId=userId)

    async def update_preferences(self, userId: str, patch: dict[str, Any]) -> UserPreferences:
        update: dict[str, Any] = {"updated_at": _now_iso()}
        if "theme" in patch:
            update["theme"] = patch["theme"]
        if "defaultPriority" in patch:
            update["default_priority"] = patch["defaultPriority"]
        if "defaultView" in patch:
            update["default_view"] = patch["defaultView"]
        if "aiModel" in patch:
            update["ai_model"] = patch["aiModel"]
        if "streamingEnabled" in patch:
            update["streaming_enabled"] = patch["streamingEnabled"]
        if "notificationsEnabled" in patch:
            update["notifications_enabled"] = patch["notificationsEnabled"]
        if "keyboardShortcutsEnabled" in patch:
            update["keyboard_shortcuts_enabled"] = patch["keyboardShortcutsEnabled"]
        res = (
            self._admin.table("user_preferences")
            .upsert({"user_id": userId, **update})
            .select("*")
            .single()
            .execute()
        )
        self._raise_if_error(res)
        return _to_preferences(cast(dict[str, Any], res.data), userId)

    # ─── Label join helpers ──────────────────────────────────────────────────

    async def _hydrate_labels(self, userId: str, task_ids: list[str]) -> dict[str, list[str]]:
        result: dict[str, list[str]] = {}
        if not task_ids:
            return result
        joins_res = (
            self._admin.table("task_labels")
            .select("task_id, label_id")
            .in_("task_id", task_ids)
            .execute()
        )
        joins = cast(list[dict[str, Any]], joins_res.data or [])
        if not joins:
            return result
        label_ids = list({j["label_id"] for j in joins})
        labels_res = (
            self._admin.table("labels")
            .select("id, name")
            .eq("user_id", userId)
            .in_("id", label_ids)
            .execute()
        )
        label_name_map = {
            r["id"]: r["name"] for r in cast(list[dict[str, Any]], labels_res.data or [])
        }
        for j in joins:
            name = label_name_map.get(j["label_id"])
            if not name:
                continue
            result.setdefault(j["task_id"], []).append(name)
        return result

    async def _sync_labels(self, userId: str, task_id: str, labels: list[str]) -> None:
        label_ids: list[str] = []
        for name in labels:
            existing = (
                self._admin.table("labels")
                .select("id")
                .eq("user_id", userId)
                .eq("name", name)
                .maybe_single()
                .execute()
            )
            if existing.data:
                label_ids.append(cast(dict[str, Any], existing.data)["id"])
            else:
                created = (
                    self._admin.table("labels")
                    .insert({"user_id": userId, "name": name})
                    .select("*")
                    .single()
                    .execute()
                )
                if created.data:
                    label_ids.append(cast(dict[str, Any], created.data)["id"])
        self._admin.table("task_labels").delete().eq("task_id", task_id).execute()
        if label_ids:
            self._admin.table("task_labels").insert(
                [{"task_id": task_id, "label_id": lid} for lid in label_ids]
            ).execute()

    # ─── Internal helpers ────────────────────────────────────────────────────

    @staticmethod
    def _raise_if_error(res: Any) -> None:
        """Raise if a supabase-py response carries an error."""
        err = getattr(res, "error", None) if hasattr(res, "error") else None
        # supabase-py v2 stores errors on res.error or raises; guard both.
        if err is not None:
            raise SupabaseError(str(err))


class TaskNotFoundError(Exception):
    """Raised when a task is not found for the given user."""


class SupabaseError(Exception):
    """Raised when a Supabase operation returns an error."""
