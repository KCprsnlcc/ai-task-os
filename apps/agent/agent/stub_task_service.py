"""StubTaskService — in-memory TaskService for tests, Python port.

Ports packages/shared/src/testing/in-memory-task-service.ts. In-memory dicts
keyed by userId. Implements every TaskService method. Generate ids as
``f"{prefix}_{uuid4().hex[:12]}"``. This is the test fixture.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from functools import cmp_to_key
from typing import Any
from uuid import uuid4

from agent.schemas.domain import (
    ActivityLog,
    Analytics,
    Category,
    Conversation,
    ExecutionLog,
    Label,
    Message,
    MessageRole,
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
    ToolCallStatus,
    UserPreferences,
)
from agent.task_service import TaskQuery


class _UserStore:
    """Per-user in-memory store partitioning all TaskService data."""

    def __init__(self, userId: str) -> None:
        self.tasks: dict[str, Task] = {}
        self.categories: dict[str, Category] = {}
        self.labels: dict[str, Label] = {}
        self.conversations: dict[str, Conversation] = {}
        self.messages: list[Message] = []
        self.tool_calls: list[ToolCall] = []
        self.execution_logs: list[ExecutionLog] = []
        self.notifications: dict[str, Notification] = {}
        self.activity_logs: list[ActivityLog] = []
        self.preferences = UserPreferences(userId=userId)

    def next_id(self, prefix: str) -> str:
        return f"{prefix}_{uuid4().hex[:12]}"


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


class StubTaskService:
    """A complete, deterministic in-memory TaskService implementation.

    Used by the pytest harness/tool tests (no network, no Supabase). It enforces
    per-user scoping (data is partitioned by userId) and mimics the behaviour of
    the Supabase-backed implementation so tests are representative.
    """

    def __init__(self) -> None:
        self._users: dict[str, _UserStore] = {}

    def _store(self, userId: str) -> _UserStore:
        s = self._users.get(userId)
        if s is None:
            s = _UserStore(userId)
            self._users[userId] = s
        return s

    # ─── Tasks ──────────────────────────────────────────────────────────────

    async def create_task(self, userId: str, input: TaskCreateInput | dict[str, Any]) -> Task:
        s = self._store(userId)
        if isinstance(input, dict):
            input = TaskCreateInput(**input)
        now = _now_iso()
        task = Task(
            id=s.next_id("t"),
            userId=userId,
            title=input.title,
            description=input.description,
            notes=input.notes,
            priority=input.priority,
            status=input.status,
            categoryId=input.categoryId,
            labels=list(input.labels),
            dueDate=input.dueDate,
            reminderAt=input.reminderAt,
            estimatedMinutes=input.estimatedMinutes,
            completedAt=None,
            archivedAt=None,
            order=input.order if input.order is not None else len(s.tasks),
            createdAt=now,
            updatedAt=now,
        )
        s.tasks[task.id] = task
        return task.model_copy(deep=True)

    async def get_task(self, userId: str, id: str) -> Task | None:
        s = self._store(userId)
        t = s.tasks.get(id)
        return t.model_copy(deep=True) if t else None

    async def get_tasks(self, userId: str, query: TaskQuery | None = None) -> list[Task]:
        s = self._store(userId)
        tasks = [t.model_copy(deep=True) for t in s.tasks.values()]
        if query:
            status = query.get("status")
            if status is not None:
                tasks = [t for t in tasks if t.status == status]
            priority = query.get("priority")
            if priority is not None:
                tasks = [t for t in tasks if t.priority == priority]
            if query.get("categoryId") is not None:
                cid = query["categoryId"]
                tasks = [t for t in tasks if t.categoryId == cid]
            labels = query.get("labels")
            if labels:
                tasks = [t for t in tasks if all(lab in t.labels for lab in labels)]
            if query.get("dueBefore") is not None:
                db = query["dueBefore"]
                tasks = [t for t in tasks if t.dueDate is not None and t.dueDate <= db]
            if query.get("dueAfter") is not None:
                da = query["dueAfter"]
                tasks = [t for t in tasks if t.dueDate is not None and t.dueDate >= da]
            if query.get("search") is not None:
                q = query["search"].lower()
                tasks = [
                    t
                    for t in tasks
                    if q in t.title.lower()
                    or (t.description is not None and q in t.description.lower())
                    or (t.notes is not None and q in t.notes.lower())
                ]
            sort_field = query.get("sortField")
            if sort_field is not None:
                direction = query.get("sortDirection", SortDirection.asc)
                tasks.sort(
                    key=cmp_to_key(lambda a, b: _compare_field(a, b, sort_field)),
                    reverse=direction == SortDirection.desc,
                )
            if query.get("limit") is not None:
                tasks = tasks[: query["limit"]]
        return tasks

    async def update_task(self, userId: str, input: TaskUpdateInput | dict[str, Any]) -> Task:
        s = self._store(userId)
        if isinstance(input, dict):
            input = TaskUpdateInput(**input)
        existing = s.tasks.get(input.id)
        if not existing:
            raise TaskNotFoundError(f"Task not found: {input.id}")
        update = input.model_dump(exclude={"id"}, exclude_unset=True)
        updated = existing.model_copy(update=update)
        updated.updatedAt = _now_iso()
        s.tasks[existing.id] = updated
        return updated.model_copy(deep=True)

    async def delete_task(self, userId: str, id: str) -> None:
        s = self._store(userId)
        if id not in s.tasks:
            raise TaskNotFoundError(f"Task not found: {id}")
        del s.tasks[id]

    async def complete_task(self, userId: str, id: str) -> Task:
        return self._set_status(
            userId, id, TaskStatus.completed, {"completedAt": _now_iso(), "archivedAt": None}
        )

    async def uncomplete_task(self, userId: str, id: str) -> Task:
        return self._set_status(userId, id, TaskStatus.active, {"completedAt": None})

    async def archive_task(self, userId: str, id: str) -> Task:
        return self._set_status(userId, id, TaskStatus.archived, {"archivedAt": _now_iso()})

    async def restore_task(self, userId: str, id: str) -> Task:
        return self._set_status(userId, id, TaskStatus.active, {"archivedAt": None})

    async def duplicate_task(self, userId: str, id: str) -> Task:
        s = self._store(userId)
        existing = s.tasks.get(id)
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
                labels=list(existing.labels),
                dueDate=existing.dueDate,
                reminderAt=existing.reminderAt,
                estimatedMinutes=existing.estimatedMinutes,
                order=existing.order,
            ),
        )

    def _set_status(self, userId: str, id: str, status: TaskStatus, extra: dict[str, Any]) -> Task:
        s = self._store(userId)
        existing = s.tasks.get(id)
        if not existing:
            raise TaskNotFoundError(f"Task not found: {id}")
        updated = existing.model_copy(update={"status": status, **extra, "updatedAt": _now_iso()})
        s.tasks[id] = updated
        return updated.model_copy(deep=True)

    # ─── Bulk ───────────────────────────────────────────────────────────────

    async def bulk_complete(self, userId: str, ids: list[str]) -> dict[str, int]:
        n = 0
        for tid in ids:
            try:
                await self.complete_task(userId, tid)
                n += 1
            except TaskNotFoundError:
                pass
        return {"updated": n}

    async def bulk_delete(self, userId: str, ids: list[str]) -> dict[str, int]:
        n = 0
        for tid in ids:
            try:
                await self.delete_task(userId, tid)
                n += 1
            except TaskNotFoundError:
                pass
        return {"deleted": n}

    async def bulk_archive(self, userId: str, ids: list[str]) -> dict[str, int]:
        n = 0
        for tid in ids:
            try:
                await self.archive_task(userId, tid)
                n += 1
            except TaskNotFoundError:
                pass
        return {"updated": n}

    async def bulk_assign_labels(
        self, userId: str, ids: list[str], labels: list[str]
    ) -> dict[str, int]:
        n = 0
        for tid in ids:
            t = await self.get_task(userId, tid)
            if not t:
                continue
            merged = list(dict.fromkeys([*t.labels, *labels]))
            await self.update_task(userId, TaskUpdateInput(id=tid, labels=merged))
            n += 1
        return {"updated": n}

    async def bulk_change_category(
        self, userId: str, ids: list[str], categoryId: str | None
    ) -> dict[str, int]:
        n = 0
        for tid in ids:
            try:
                await self.update_task(userId, TaskUpdateInput(id=tid, categoryId=categoryId))
                n += 1
            except TaskNotFoundError:
                pass
        return {"updated": n}

    async def bulk_change_priority(
        self, userId: str, ids: list[str], priority: Priority
    ) -> dict[str, int]:
        n = 0
        for tid in ids:
            try:
                await self.update_task(userId, TaskUpdateInput(id=tid, priority=priority))
                n += 1
            except TaskNotFoundError:
                pass
        return {"updated": n}

    # ─── Categories & labels ─────────────────────────────────────────────────

    async def list_categories(self, userId: str) -> list[Category]:
        return [c.model_copy(deep=True) for c in self._store(userId).categories.values()]

    async def list_labels(self, userId: str) -> list[Label]:
        return [lab.model_copy(deep=True) for lab in self._store(userId).labels.values()]

    async def create_category(self, userId: str, input: dict[str, Any]) -> Category:
        s = self._store(userId)
        now = _now_iso()
        category = Category(
            id=s.next_id("cat"),
            userId=userId,
            name=input["name"],
            color=input.get("color"),
            createdAt=now,
            updatedAt=now,
        )
        s.categories[category.id] = category
        return category.model_copy(deep=True)

    async def update_category(self, userId: str, id: str, patch: dict[str, Any]) -> Category:
        s = self._store(userId)
        existing = s.categories.get(id)
        if not existing:
            raise CategoryNotFoundError(f"Category not found: {id}")
        update: dict[str, Any] = {"updatedAt": _now_iso()}
        if "name" in patch:
            update["name"] = patch["name"]
        if "color" in patch:
            update["color"] = patch["color"]
        updated = existing.model_copy(update=update)
        s.categories[id] = updated
        return updated.model_copy(deep=True)

    async def delete_category(self, userId: str, id: str) -> None:
        s = self._store(userId)
        if id not in s.categories:
            raise CategoryNotFoundError(f"Category not found: {id}")
        del s.categories[id]

    async def create_label(self, userId: str, input: dict[str, Any]) -> Label:
        s = self._store(userId)
        label = Label(
            id=s.next_id("label"),
            userId=userId,
            name=input["name"],
            color=input.get("color"),
            createdAt=_now_iso(),
        )
        s.labels[label.id] = label
        return label.model_copy(deep=True)

    async def update_label(self, userId: str, id: str, patch: dict[str, Any]) -> Label:
        s = self._store(userId)
        existing = s.labels.get(id)
        if not existing:
            raise LabelNotFoundError(f"Label not found: {id}")
        update: dict[str, Any] = {}
        if "name" in patch:
            update["name"] = patch["name"]
        if "color" in patch:
            update["color"] = patch["color"]
        updated = existing.model_copy(update=update)
        s.labels[id] = updated
        return updated.model_copy(deep=True)

    async def delete_label(self, userId: str, id: str) -> None:
        s = self._store(userId)
        if id not in s.labels:
            raise LabelNotFoundError(f"Label not found: {id}")
        del s.labels[id]

    # ─── Analytics ───────────────────────────────────────────────────────────

    async def get_analytics(self, userId: str) -> Analytics:
        s = self._store(userId)
        tasks = list(s.tasks.values())
        now = datetime.now(UTC)
        start_today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        # Python weekday() returns 0=Monday, matching the TS expression
        # ((now.getDay() + 6) % 7) which converts JS getDay() (0=Sunday) to
        # Monday=0. No conversion needed here — weekday() is already Monday=0.
        start_week = start_today - timedelta(days=now.weekday())
        start_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

        def _dt(v: str) -> datetime:
            return datetime.fromisoformat(v)

        completed_today = sum(
            1 for t in tasks if t.completedAt and _dt(t.completedAt) >= start_today
        )
        completed_this_week = sum(
            1 for t in tasks if t.completedAt and _dt(t.completedAt) >= start_week
        )
        completed_this_month = sum(
            1 for t in tasks if t.completedAt and _dt(t.completedAt) >= start_month
        )
        active = sum(1 for t in tasks if t.status == TaskStatus.active)
        overdue = sum(
            1 for t in tasks if t.status == TaskStatus.active and t.dueDate and _dt(t.dueDate) < now
        )
        productivity = min(
            100, round((completed_this_week / max(1, active + completed_this_week)) * 100)
        )
        completion_times = [
            (_dt(t.completedAt) - _dt(t.createdAt)).total_seconds() / 60
            for t in tasks
            if t.completedAt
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
        s = self._store(userId)
        now = _now_iso()
        conv = Conversation(
            id=s.next_id("conv"),
            userId=userId,
            title=title,
            pinned=False,
            createdAt=now,
            updatedAt=now,
        )
        s.conversations[conv.id] = conv
        return conv.model_copy(deep=True)

    async def list_conversations(self, userId: str) -> list[Conversation]:
        convs = list(self._store(userId).conversations.values())
        convs.sort(key=lambda c: c.updatedAt, reverse=True)
        return [c.model_copy(deep=True) for c in convs]

    async def get_conversation(self, userId: str, id: str) -> Conversation | None:
        c = self._store(userId).conversations.get(id)
        return c.model_copy(deep=True) if c else None

    async def update_conversation(
        self, userId: str, id: str, patch: dict[str, Any]
    ) -> Conversation:
        s = self._store(userId)
        existing = s.conversations.get(id)
        if not existing:
            raise ConversationNotFoundError(f"Conversation not found: {id}")
        update: dict[str, Any] = {"updatedAt": _now_iso()}
        if "title" in patch:
            update["title"] = patch["title"]
        if "pinned" in patch:
            update["pinned"] = patch["pinned"]
        updated = existing.model_copy(update=update)
        s.conversations[id] = updated
        return updated.model_copy(deep=True)

    async def delete_conversation(self, userId: str, id: str) -> None:
        s = self._store(userId)
        s.conversations.pop(id, None)
        s.messages = [m for m in s.messages if m.conversationId != id]

    async def list_messages(self, userId: str, conversationId: str) -> list[Message]:
        s = self._store(userId)
        return [m.model_copy(deep=True) for m in s.messages if m.conversationId == conversationId]

    async def append_message(self, userId: str, msg: dict[str, Any]) -> Message:
        s = self._store(userId)
        m = Message(
            id=s.next_id("msg"),
            conversationId=msg["conversationId"],
            role=MessageRole(msg["role"]),
            content=msg["content"],
            toolCalls=list(msg.get("toolCalls", [])),
            createdAt=_now_iso(),
        )
        s.messages.append(m)
        if m.role == MessageRole.user:
            conv = s.conversations.get(m.conversationId)
            if conv and conv.title == "New conversation":
                conv.title = m.content[:40] or "New conversation"
                conv.updatedAt = _now_iso()
        return m.model_copy(deep=True)

    # ─── Observability ───────────────────────────────────────────────────────

    async def record_tool_call(self, userId: str, call: dict[str, Any]) -> ToolCall:
        s = self._store(userId)
        rec = ToolCall(
            id=s.next_id("tc"),
            conversationId=call.get("conversationId"),
            messageId=call.get("messageId"),
            toolName=call["toolName"],
            arguments=call.get("arguments", {}),
            result=call.get("result"),
            status=ToolCallStatus(call["status"]),
            error=call.get("error"),
            correlationId=call["correlationId"],
            startedAt=call["startedAt"],
            finishedAt=call.get("finishedAt"),
            durationMs=call.get("durationMs"),
            retryCount=call.get("retryCount", 0),
        )
        s.tool_calls.append(rec)
        return rec.model_copy(deep=True)

    async def record_execution_log(self, userId: str, log: dict[str, Any]) -> ExecutionLog:
        s = self._store(userId)
        rec = ExecutionLog(
            id=s.next_id("log"),
            correlationId=log["correlationId"],
            userId=userId,
            timestamp=log["timestamp"],
            latencyMs=log["latencyMs"],
            model=log["model"],
            promptTokenCount=log.get("promptTokenCount"),
            completionTokenCount=log.get("completionTokenCount"),
            totalTokenCount=log.get("totalTokenCount"),
            estimatedCostUsd=log.get("estimatedCostUsd"),
            selectedTool=log.get("selectedTool"),
            arguments=log.get("arguments"),
            result=log.get("result"),
            error=log.get("error"),
            retryCount=log.get("retryCount", 0),
        )
        s.execution_logs.append(rec)
        return rec.model_copy(deep=True)

    # ─── Notifications ───────────────────────────────────────────────────────

    async def list_notifications(self, userId: str) -> list[Notification]:
        notifs = list(self._store(userId).notifications.values())
        notifs.sort(key=lambda n: n.createdAt, reverse=True)
        return [n.model_copy(deep=True) for n in notifs]

    async def create_notification(self, userId: str, input: dict[str, Any]) -> Notification:
        s = self._store(userId)
        n = Notification(
            id=s.next_id("notif"),
            userId=userId,
            kind=NotificationKind(input["kind"]),
            title=input["title"],
            body=input.get("body"),
            read=False,
            createdAt=_now_iso(),
        )
        s.notifications[n.id] = n
        return n.model_copy(deep=True)

    async def mark_notification_read(self, userId: str, id: str, read: bool) -> Notification:
        s = self._store(userId)
        existing = s.notifications.get(id)
        if not existing:
            raise NotificationNotFoundError(f"Notification not found: {id}")
        updated = existing.model_copy(update={"read": read})
        s.notifications[id] = updated
        return updated.model_copy(deep=True)

    async def delete_notification(self, userId: str, id: str) -> None:
        s = self._store(userId)
        if id not in s.notifications:
            raise NotificationNotFoundError(f"Notification not found: {id}")
        del s.notifications[id]

    # ─── Activity logs ───────────────────────────────────────────────────────

    async def log_activity(self, userId: str, input: dict[str, Any]) -> ActivityLog:
        s = self._store(userId)
        log = ActivityLog(
            id=s.next_id("act"),
            userId=userId,
            action=input["action"],
            entityType=input.get("entityType"),
            entityId=input.get("entityId"),
            metadata=input.get("metadata"),
            createdAt=_now_iso(),
        )
        s.activity_logs.append(log)
        return log.model_copy(deep=True)

    async def list_activity_logs(self, userId: str, limit: int = 50) -> list[ActivityLog]:
        logs = list(self._store(userId).activity_logs)
        logs.sort(key=lambda log: log.createdAt, reverse=True)
        return [log.model_copy(deep=True) for log in logs[:limit]]

    # ─── Execution observability (reads) ─────────────────────────────────────

    async def list_execution_logs(self, userId: str, limit: int = 50) -> list[ExecutionLog]:
        logs = list(self._store(userId).execution_logs)
        logs.sort(key=lambda log: log.timestamp, reverse=True)
        return [log.model_copy(deep=True) for log in logs[:limit]]

    async def list_tool_calls(self, userId: str, limit: int = 50) -> list[ToolCall]:
        calls = list(self._store(userId).tool_calls)
        calls.sort(key=lambda t: t.startedAt, reverse=True)
        return [t.model_copy(deep=True) for t in calls[:limit]]

    # ─── Preferences ─────────────────────────────────────────────────────────

    async def get_preferences(self, userId: str) -> UserPreferences:
        return self._store(userId).preferences.model_copy(deep=True)

    async def update_preferences(self, userId: str, patch: dict[str, Any]) -> UserPreferences:
        s = self._store(userId)
        s.preferences = s.preferences.model_copy(update=patch)
        return s.preferences.model_copy(deep=True)


# ─── Helpers ─────────────────────────────────────────────────────────────────


def _compare_field(a: Task, b: Task, field: SortField) -> int:
    """Compare two tasks on the given sort field (ascending)."""
    if field == SortField.dueDate:
        if a.dueDate is None and b.dueDate is None:
            return 0
        if a.dueDate is None:
            return 1
        if b.dueDate is None:
            return -1
        return -1 if a.dueDate < b.dueDate else (1 if a.dueDate > b.dueDate else 0)
    if field == SortField.priority:
        weights = {Priority.low: 1, Priority.medium: 2, Priority.high: 3, Priority.urgent: 4}
        return weights[a.priority] - weights[b.priority]
    if field == SortField.title:
        # Case-insensitive comparison to approximate JS localeCompare() default
        # behaviour, which treats 'A' and 'a' as equal for primary ordering.
        # Plain code-point comparison would sort uppercase before lowercase
        # ('Zebra' < 'apple'), diverging from localeCompare.
        a_title = a.title.lower()
        b_title = b.title.lower()
        if a_title == b_title:
            return 0
        return -1 if a_title < b_title else 1
    if field == SortField.createdAt:
        return -1 if a.createdAt < b.createdAt else (1 if a.createdAt > b.createdAt else 0)
    if field == SortField.updatedAt:
        return -1 if a.updatedAt < b.updatedAt else (1 if a.updatedAt > b.updatedAt else 0)
    return 0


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
            cursor = cursor - timedelta(days=1)
        else:
            break
    return streak


# ─── Errors ──────────────────────────────────────────────────────────────────


class TaskNotFoundError(Exception):
    """Raised when a task is not found for the given user."""


class CategoryNotFoundError(Exception):
    """Raised when a category is not found for the given user."""


class LabelNotFoundError(Exception):
    """Raised when a label is not found for the given user."""


class ConversationNotFoundError(Exception):
    """Raised when a conversation is not found for the given user."""


class NotificationNotFoundError(Exception):
    """Raised when a notification is not found for the given user."""
