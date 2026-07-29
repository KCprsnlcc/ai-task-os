"""Tests for the bulk tools: create, complete, delete, archive, assign labels,
change category, change priority.

Verifies the tools port the TS behaviour verbatim (names, descriptions,
permissions, retry overrides) and delegate to the TaskService correctly.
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


async def _seed(svc: StubTaskService, n: int) -> list[str]:
    ids: list[str] = []
    for i in range(n):
        t = await svc.create_task("u1", {"title": f"T{i}"})
        ids.append(t.id)
    return ids


# ─── bulk_create ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_create_creates_tasks() -> None:
    svc = StubTaskService()
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_create"].ainvoke({"tasks": [{"title": "A"}, {"title": "B"}]})
    assert res["created"] == 2
    tasks = await svc.get_tasks("u1")
    assert len(tasks) == 2


def test_bulk_create_spec() -> None:
    spec = _spec("bulk_create")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry == {"maxAttempts": 2, "backoffMs": 300}


# ─── bulk_complete ────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_complete_returns_count() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 3)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_complete"].ainvoke({"ids": ids})
    assert res["updated"] == 3


def test_bulk_complete_spec() -> None:
    spec = _spec("bulk_complete")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry == {"maxAttempts": 2, "backoffMs": 300}


# ─── bulk_delete ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_delete_returns_count() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 2)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_delete"].ainvoke({"ids": ids})
    assert res["deleted"] == 2
    assert await svc.get_tasks("u1") == []


def test_bulk_delete_spec() -> None:
    spec = _spec("bulk_delete")
    assert spec.permission is ToolPermission.destructive
    assert spec.retry == {"maxAttempts": 1, "backoffMs": 0}


# ─── bulk_archive ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_archive_returns_count() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 2)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_archive"].ainvoke({"ids": ids})
    assert res["updated"] == 2


def test_bulk_archive_spec() -> None:
    spec = _spec("bulk_archive")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry == {"maxAttempts": 2, "backoffMs": 300}


# ─── bulk_assign_labels ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_assign_labels_merges() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 2)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_assign_labels"].ainvoke({"ids": ids, "labels": ["finance"]})
    assert res["updated"] == 2
    tasks = await svc.get_tasks("u1")
    assert all("finance" in t.labels for t in tasks)


def test_bulk_assign_labels_spec() -> None:
    spec = _spec("bulk_assign_labels")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry is None


# ─── bulk_change_category ─────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_change_category() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 2)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_change_category"].ainvoke({"ids": ids, "categoryId": "work"})
    assert res["updated"] == 2
    tasks = await svc.get_tasks("u1")
    assert all(t.categoryId == "work" for t in tasks)


@pytest.mark.asyncio
async def test_bulk_change_category_null_clears() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 1)
    await svc.update_task("u1", {"id": ids[0], "categoryId": "work"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    await tools["bulk_change_category"].ainvoke({"ids": ids, "categoryId": None})
    tasks = await svc.get_tasks("u1")
    assert tasks[0].categoryId is None


def test_bulk_change_category_spec() -> None:
    spec = _spec("bulk_change_category")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry is None


# ─── bulk_change_priority ─────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_bulk_change_priority() -> None:
    svc = StubTaskService()
    ids = await _seed(svc, 2)
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["bulk_change_priority"].ainvoke({"ids": ids, "priority": "urgent"})
    assert res["updated"] == 2
    tasks = await svc.get_tasks("u1")
    assert all(t.priority == "urgent" for t in tasks)


def test_bulk_change_priority_spec() -> None:
    spec = _spec("bulk_change_priority")
    assert spec.permission is ToolPermission.bulk
    assert spec.retry is None
