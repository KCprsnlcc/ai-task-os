"""Tests for the CRUD tools (create/get/get_many/update/delete).

Verifies the tools port the TS behaviour verbatim: names, descriptions,
permissions, retry overrides, and argument schemas match the TS source, and
the execute functions delegate to the TaskService correctly.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from agent.permissions import ToolPermission
from agent.stub_task_service import StubTaskService
from agent.tools import ALL_TOOL_SPECS, all_tool_names, build_tools
from agent.tools.base import ToolContext


def _ctx(svc: StubTaskService) -> ToolContext:
    return ToolContext(user_id="u1", service=svc, correlation_id="c1")


# ─── Registration order / catalogue ───────────────────────────────────────────


def test_all_tools_has_24_in_order() -> None:
    names = all_tool_names()
    assert names[0] == "create_task"
    assert len(names) == 24


def test_all_tool_specs_order_matches_plan() -> None:
    # 24 tools in the plan's registration order (the plan adds bulk_create,
    # which is not in the TS allTools array, to reach 24 — see task brief).
    expected = [
        "create_task",
        "get_task",
        "get_tasks",
        "update_task",
        "delete_task",
        "complete_task",
        "uncomplete_task",
        "archive_task",
        "restore_task",
        "duplicate_task",
        "bulk_create",
        "bulk_complete",
        "bulk_delete",
        "bulk_archive",
        "bulk_assign_labels",
        "bulk_change_category",
        "bulk_change_priority",
        "search_tasks",
        "filter_tasks",
        "sort_tasks",
        "summarize_tasks",
        "schedule_tasks",
        "suggest_priorities",
        "estimate_duration",
    ]
    assert [s.name for s in ALL_TOOL_SPECS] == expected


# ─── create_task ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_create_tool_creates_task() -> None:
    svc = StubTaskService()
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["create_task"].ainvoke({"title": "Write spec"})
    assert res["created"] is True
    assert res["task"]["title"] == "Write spec"


@pytest.mark.asyncio
async def test_create_tool_validates_min_title_length() -> None:
    svc = StubTaskService()
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    with pytest.raises(ValidationError):
        await tools["create_task"].ainvoke({"title": ""})


def test_create_task_spec_metadata() -> None:
    spec = next(s for s in ALL_TOOL_SPECS if s.name == "create_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry == {"maxAttempts": 2, "backoffMs": 200}
    assert spec.description.startswith("Create a new task.")
    assert len(spec.examples) == 2


# ─── get_task ─────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_get_task_returns_task() -> None:
    svc = StubTaskService()
    created = await svc.create_task("u1", {"title": "A"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["get_task"].ainvoke({"id": created.id})
    assert res["task"]["id"] == created.id


@pytest.mark.asyncio
async def test_get_task_returns_null_when_missing() -> None:
    svc = StubTaskService()
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["get_task"].ainvoke({"id": "nope"})
    assert res["task"] is None


def test_get_task_spec_metadata() -> None:
    spec = next(s for s in ALL_TOOL_SPECS if s.name == "get_task")
    assert spec.permission is ToolPermission.read
    assert spec.retry is None
    assert spec.description == "Fetch a single task by its id."


# ─── get_tasks ────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_get_tasks_filters_by_status() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "A"})
    await svc.create_task("u1", {"title": "B"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["get_tasks"].ainvoke({"status": "active"})
    assert res["count"] == 2
    assert len(res["tasks"]) == 2


@pytest.mark.asyncio
async def test_get_tasks_search() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "Finance report"})
    await svc.create_task("u1", {"title": "Walk dog"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["get_tasks"].ainvoke({"search": "finance"})
    assert res["count"] == 1
    assert res["tasks"][0]["title"] == "Finance report"


def test_get_tasks_spec_metadata() -> None:
    spec = next(s for s in ALL_TOOL_SPECS if s.name == "get_tasks")
    assert spec.permission is ToolPermission.read
    assert spec.retry is None
    assert spec.description.startswith("List tasks with optional filters")


# ─── update_task ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_update_task_patches_fields() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["update_task"].ainvoke({"id": t.id, "priority": "urgent"})
    assert res["updated"] is True
    assert res["task"]["priority"] == "urgent"


def test_update_task_spec_metadata() -> None:
    spec = next(s for s in ALL_TOOL_SPECS if s.name == "update_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry == {"maxAttempts": 2, "backoffMs": 200}


# ─── delete_task ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_delete_task_removes_task() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["delete_task"].ainvoke({"id": t.id})
    assert res["deleted"] is True
    assert res["id"] == t.id
    assert await svc.get_task("u1", t.id) is None


def test_delete_task_spec_metadata() -> None:
    spec = next(s for s in ALL_TOOL_SPECS if s.name == "delete_task")
    assert spec.permission is ToolPermission.destructive
    assert spec.retry == {"maxAttempts": 1, "backoffMs": 0}
    assert spec.description.startswith("Permanently delete a single task")
