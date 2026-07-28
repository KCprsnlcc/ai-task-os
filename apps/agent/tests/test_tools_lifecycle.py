"""Tests for the lifecycle tools: complete, uncomplete, archive, restore, duplicate.

Verifies the tools port the TS behaviour verbatim (names, descriptions,
permissions, retry) and delegate to the TaskService correctly.
"""

from __future__ import annotations

import pytest

from agent.permissions import ToolPermission
from agent.stub_task_service import StubTaskService
from agent.tools import ALL_TOOL_SPECS, build_tools
from agent.tools.base import ToolContext, ToolSpec


def _ctx(svc: StubTaskService) -> ToolContext:
    return ToolContext(user_id="u1", service=svc, correlation_id="c1")


def _spec(name: str) -> ToolSpec:
    return next(s for s in ALL_TOOL_SPECS if s.name == name)


# ─── complete_task ────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_complete_task_sets_completed() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    res = await tools["complete_task"].ainvoke({"id": t.id})
    assert res["task"]["status"] == "completed"
    assert res["task"]["completedAt"] is not None


def test_complete_task_spec() -> None:
    spec = _spec("complete_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry is None
    assert spec.description == "Mark a single task as completed (sets completedAt)."


# ─── uncomplete_task ──────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_uncomplete_task_clears_completed() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    await svc.complete_task("u1", t.id)
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    res = await tools["uncomplete_task"].ainvoke({"id": t.id})
    assert res["task"]["status"] == "active"
    assert res["task"]["completedAt"] is None


def test_uncomplete_task_spec() -> None:
    spec = _spec("uncomplete_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry is None


# ─── archive_task ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_archive_task_sets_archived() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    res = await tools["archive_task"].ainvoke({"id": t.id})
    assert res["task"]["status"] == "archived"
    assert res["task"]["archivedAt"] is not None


def test_archive_task_spec() -> None:
    spec = _spec("archive_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry is None
    assert spec.description.startswith("Archive a single task")


# ─── restore_task ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_restore_task_back_to_active() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    await svc.archive_task("u1", t.id)
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    res = await tools["restore_task"].ainvoke({"id": t.id})
    assert res["task"]["status"] == "active"
    assert res["task"]["archivedAt"] is None


def test_restore_task_spec() -> None:
    spec = _spec("restore_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry is None


# ─── duplicate_task ───────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_duplicate_task_creates_copy() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "Original"})
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    res = await tools["duplicate_task"].ainvoke({"id": t.id})
    assert res["task"]["id"] != t.id
    assert res["task"]["title"] == "Copy of Original"


def test_duplicate_task_spec() -> None:
    spec = _spec("duplicate_task")
    assert spec.permission is ToolPermission.write
    assert spec.retry is None
    assert spec.description.startswith("Create a copy of an existing task")
