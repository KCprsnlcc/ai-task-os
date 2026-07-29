"""Tests for Pydantic domain schemas mirroring the TS Zod schemas 1:1."""

import pytest
from pydantic import ValidationError

from agent.schemas.domain import Priority, Task, TaskCreateInput, TaskUpdateInput


def test_priority_values() -> None:
    assert Priority.values() == ["low", "medium", "high", "urgent"]


def test_task_create_input_defaults_match_zod() -> None:
    # Zod: priority default 'medium', status default 'active', labels default [], order default 0
    t = TaskCreateInput(title="x")
    assert t.priority == "medium"
    assert t.status == "active"
    assert t.labels == []
    assert t.order == 0


def test_task_create_input_omits_completed_at_and_archived_at() -> None:
    fields = TaskCreateInput.model_fields.keys()
    assert "completedAt" not in fields
    assert "archivedAt" not in fields
    # Zod .omit() strips the fields from input (Zod default strips unknown keys).
    t = TaskCreateInput.model_validate({"title": "x", "completedAt": "2026-01-01T00:00:00Z"})
    assert "completedAt" not in t.model_dump()
    assert "archivedAt" not in t.model_dump()


def test_task_round_trip() -> None:
    data = {
        "id": "t1",
        "userId": "u1",
        "title": "Test",
        "priority": "high",
        "status": "active",
        "labels": ["a"],
        "order": 1,
        "createdAt": "2026-07-29T00:00:00Z",
        "updatedAt": "2026-07-29T00:00:00Z",
    }
    t = Task.model_validate(data)
    assert t.title == "Test"
    assert t.priority == "high"


def test_task_update_input_id_required_others_optional() -> None:
    # Zod: TaskBase.partial().extend({ id }) — id required, all TaskBase fields optional.
    t = TaskUpdateInput(id="t1")
    assert t.id == "t1"
    assert t.title is None
    assert t.priority is None
    # id must remain required: omitting it should raise.
    with pytest.raises(ValidationError):
        TaskUpdateInput()  # type: ignore[call-arg]
