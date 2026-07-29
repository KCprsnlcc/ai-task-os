"""Domain models mirroring packages/shared/src/schemas/domain.ts Zod schemas.

Field names are camelCase to match the JSON wire format used by the TS stack.
The TS Zod schemas are the single source of truth; these Pydantic v2 models
mirror them 1:1 including defaults, optional/nullable fields, and the
``.omit()``/``.partial()`` derivations used for task input schemas.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field, field_validator


class _DomainEnum(StrEnum):
    """Base for domain string enums, exposing ``values()`` for Zod parity."""

    @classmethod
    def values(cls) -> list[str]:
        return [member.value for member in cls]


class Priority(_DomainEnum):
    low = "low"
    medium = "medium"
    high = "high"
    urgent = "urgent"


class TaskStatus(_DomainEnum):
    active = "active"
    completed = "completed"
    archived = "archived"


class SortField(_DomainEnum):
    dueDate = "dueDate"
    priority = "priority"
    title = "title"  # type: ignore[assignment]  # shadows str.title()
    createdAt = "createdAt"
    updatedAt = "updatedAt"


class SortDirection(_DomainEnum):
    asc = "asc"
    desc = "desc"


class Theme(_DomainEnum):
    light = "light"
    dark = "dark"
    system = "system"


class MessageRole(_DomainEnum):
    user = "user"
    assistant = "assistant"
    system = "system"
    tool = "tool"


class ToolCallStatus(_DomainEnum):
    pending = "pending"
    validated = "validated"
    executing = "executing"
    success = "success"
    failed = "failed"
    rolled_back = "rolled_back"


class NotificationKind(_DomainEnum):
    info = "info"
    success = "success"
    warning = "warning"
    error = "error"


_HEX = r"^#[0-9a-fA-F]{6}$"


def _validate_iso_datetime(v: str | None) -> str | None:
    """Reject malformed date strings and strip UTC suffixes.

    Mirrors the TS ``IsoDateTimeSchema`` refine: a non-null value must parse
    as a real ISO 8601 date-time. Additionally strips any trailing "Z" or
    timezone offset so the stored value is interpreted as LOCAL time by the
    browser (which would otherwise convert "15:00Z" to local time, shifting
    the displayed hour by the timezone offset).
    """
    if v is None or v == "":
        return v
    # Strip UTC "Z" suffix and any timezone offset (+HH:MM / -HH:MM) so the
    # browser interprets the stored value as local time, not UTC.
    cleaned = v
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1]
    else:
        # Strip trailing +HH:MM or -HH:MM offset
        import re

        m = re.search(r"[+-]\d{2}:\d{2}$", cleaned)
        if m:
            cleaned = cleaned[: m.start()]
    try:
        datetime.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValueError("Expected an ISO 8601 date-time string") from exc
    return cleaned


class Category(BaseModel):
    id: str
    userId: str
    name: str = Field(min_length=1, max_length=80)
    color: str | None = Field(default=None, pattern=_HEX)
    createdAt: str
    updatedAt: str


class Label(BaseModel):
    id: str
    userId: str
    name: str = Field(min_length=1, max_length=40)
    color: str | None = Field(default=None, pattern=_HEX)
    createdAt: str


class TaskBase(BaseModel):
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
    completedAt: str | None = None
    archivedAt: str | None = None
    order: int = 0

    _validate_due_date = field_validator("dueDate", "reminderAt", mode="before")(
        _validate_iso_datetime
    )


class Task(TaskBase):
    id: str
    userId: str
    createdAt: str
    updatedAt: str


class TaskCreateInput(BaseModel):
    """TaskBase with completedAt/archivedAt omitted (Zod ``.omit``).

    Mirrors ``TaskBaseSchema.partial({...}).omit({ completedAt, archivedAt })``.
    Fields with Zod defaults (priority, status, labels, order) keep their
    defaults so callers may omit them. The only required field is ``title``.
    """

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

    _validate_due_date = field_validator("dueDate", "reminderAt", mode="before")(
        _validate_iso_datetime
    )


class TaskUpdateInput(BaseModel):
    """TaskBase.partial().extend({ id }) — all TaskBase fields optional, id required.

    Mirrors ``TaskBaseSchema.partial().extend({ id: z.string() })``. Every
    TaskBase field is optional (default ``None``); ``id`` is required.
    """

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

    _validate_due_date = field_validator("dueDate", "reminderAt", mode="before")(
        _validate_iso_datetime
    )


class Conversation(BaseModel):
    id: str
    userId: str
    title: str = "New conversation"
    pinned: bool = False
    createdAt: str
    updatedAt: str


class Message(BaseModel):
    id: str
    conversationId: str
    role: MessageRole
    content: str
    toolCalls: list[str] = Field(default_factory=list)
    createdAt: str


class ToolCall(BaseModel):
    id: str
    conversationId: str | None = None
    messageId: str | None = None
    toolName: str
    arguments: dict[str, Any]
    result: Any | None = None
    status: ToolCallStatus
    error: str | None = None
    correlationId: str
    startedAt: str
    finishedAt: str | None = None
    durationMs: int | None = None
    retryCount: int = 0


class ExecutionLog(BaseModel):
    id: str
    correlationId: str
    userId: str | None = None
    timestamp: str
    latencyMs: int
    model: str
    promptTokenCount: int | None = None
    completionTokenCount: int | None = None
    totalTokenCount: int | None = None
    estimatedCostUsd: float | None = None
    selectedTool: str | None = None
    arguments: dict[str, Any] | None = None
    result: Any | None = None
    error: str | None = None
    retryCount: int = 0


class UserPreferences(BaseModel):
    userId: str
    theme: Theme = Theme.system
    defaultPriority: Priority = Priority.medium
    defaultView: str = "today"
    aiModel: str = "openai/gpt-4o-mini"
    streamingEnabled: bool = True
    notificationsEnabled: bool = True
    keyboardShortcutsEnabled: bool = True


class Notification(BaseModel):
    id: str
    userId: str
    kind: NotificationKind
    title: str
    body: str | None = None
    read: bool = False
    createdAt: str


class ActivityLog(BaseModel):
    id: str
    userId: str
    action: str
    entityType: str | None = None
    entityId: str | None = None
    metadata: dict[str, Any] | None = None
    createdAt: str


class Analytics(BaseModel):
    completedToday: int = Field(ge=0)
    completedThisWeek: int = Field(ge=0)
    completedThisMonth: int = Field(ge=0)
    productivityScore: float = Field(ge=0, le=100)
    streakDays: int = Field(ge=0)
    averageCompletionMinutes: float | None = Field(default=None, ge=0)
    totalActive: int = Field(ge=0)
    totalOverdue: int = Field(ge=0)
