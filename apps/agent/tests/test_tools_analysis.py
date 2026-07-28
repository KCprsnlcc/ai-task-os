"""Tests for the analysis tools: search, filter, sort, summarize, schedule,
suggest_priorities, estimate_duration.

Verifies the tools port the TS behaviour verbatim (names, descriptions,
permissions) and that the ``scopeRange`` / ``compareTasks`` / ``nullableDateCmp``
helpers and the ``proposed`` shape match the TS source.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, SortDirection, SortField, Task
from agent.stub_task_service import StubTaskService
from agent.tools import ALL_TOOL_SPECS, build_tools
from agent.tools.analysis import _compare_tasks, _nullable_date_cmp, _scope_range
from agent.tools.base import ToolContext, ToolSpec


def _ctx(svc: StubTaskService) -> ToolContext:
    return ToolContext(user_id="u1", service=svc, correlation_id="c1")


def _spec(name: str) -> ToolSpec:
    return next(s for s in ALL_TOOL_SPECS if s.name == name)


def _task(**overrides: object) -> Task:
    now = datetime.now(UTC).isoformat()
    base: dict[str, object] = {
        "id": "x",
        "userId": "u1",
        "title": "T",
        "createdAt": now,
        "updatedAt": now,
    }
    base.update(overrides)
    return Task.model_validate(base)


# ─── search_tasks ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_search_tasks_matches_text() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "Finance report"})
    await svc.create_task("u1", {"title": "Walk dog"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["search_tasks"].ainvoke({"query": "finance"})
    assert res["count"] == 1
    assert res["tasks"][0]["title"] == "Finance report"


def test_search_tasks_spec() -> None:
    spec = _spec("search_tasks")
    assert spec.permission is ToolPermission.read
    assert spec.retry is None


# ─── filter_tasks ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_filter_tasks_by_priority() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "A", "priority": "urgent"})
    await svc.create_task("u1", {"title": "B", "priority": "low"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["filter_tasks"].ainvoke({"priority": "urgent"})
    assert res["count"] == 1


def test_filter_tasks_spec() -> None:
    spec = _spec("filter_tasks")
    assert spec.permission is ToolPermission.read


# ─── sort_tasks + compareTasks/nullableDateCmp ────────────────────────────────


def test_nullable_date_cmp_both_none() -> None:
    assert _nullable_date_cmp(None, None) == 0


def test_nullable_date_cmp_a_none_sorts_last() -> None:
    assert _nullable_date_cmp(None, "2026-01-01") == 1


def test_nullable_date_cmp_b_none_sorts_last() -> None:
    assert _nullable_date_cmp("2026-01-01", None) == -1


def test_nullable_date_cmp_ordered() -> None:
    assert _nullable_date_cmp("2026-01-01", "2026-02-01") == -1


def test_compare_tasks_priority_desc() -> None:
    a = _task(priority=Priority.low)
    b = _task(priority=Priority.urgent)
    # desc → urgent first → b before a → cmp(a,b) should be positive
    assert _compare_tasks(a, b, SortField.priority, SortDirection.desc) > 0


def test_compare_tasks_priority_asc() -> None:
    a = _task(priority=Priority.low)
    b = _task(priority=Priority.urgent)
    # asc → low first → a before b → cmp(a,b) should be negative
    assert _compare_tasks(a, b, SortField.priority, SortDirection.asc) < 0


def test_compare_tasks_due_date_null_sorts_last_asc() -> None:
    a = _task(dueDate=None)
    b = _task(dueDate="2026-01-01")
    assert _compare_tasks(a, b, SortField.dueDate, SortDirection.asc) > 0


@pytest.mark.asyncio
async def test_sort_tasks_returns_sorted() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "Zebra"})
    await svc.create_task("u1", {"title": "Apple"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["sort_tasks"].ainvoke({"sortField": "title", "sortDirection": "asc"})
    assert res["sortField"] == "title"
    assert res["sortDirection"] == "asc"
    assert res["tasks"][0]["title"] == "Apple"
    assert res["tasks"][1]["title"] == "Zebra"


def test_sort_tasks_spec() -> None:
    spec = _spec("sort_tasks")
    assert spec.permission is ToolPermission.read


# ─── summarize_tasks + scopeRange ─────────────────────────────────────────────


def test_scope_range_all_empty() -> None:
    assert _scope_range("all", datetime.now(UTC)) == {}


def test_scope_range_today_has_start_and_end() -> None:
    rng = _scope_range("today", datetime.now(UTC))
    assert "start" in rng
    assert "end" in rng


def test_scope_range_overdue_only_end() -> None:
    rng = _scope_range("overdue", datetime.now(UTC))
    assert "end" in rng
    assert "start" not in rng


def test_scope_range_this_week_has_start_and_end() -> None:
    rng = _scope_range("this_week", datetime.now(UTC))
    assert "start" in rng
    assert "end" in rng


def test_scope_range_this_month_has_start_and_end() -> None:
    rng = _scope_range("this_month", datetime.now(UTC))
    assert "start" in rng
    assert "end" in rng


@pytest.mark.asyncio
async def test_summarize_tasks_scope_all() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "A", "priority": "urgent"})
    await svc.create_task("u1", {"title": "B", "priority": "low"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["summarize_tasks"].ainvoke({"scope": "all"})
    assert res["scope"] == "all"
    assert res["total"] == 2
    assert res["active"] == 2
    assert res["byPriority"]["urgent"] == 1
    assert res["byPriority"]["low"] == 1
    assert "summary" in res


def test_summarize_tasks_spec() -> None:
    spec = _spec("summarize_tasks")
    assert spec.permission is ToolPermission.read


# ─── schedule_tasks ───────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_schedule_tasks_proposed_shape() -> None:
    svc = StubTaskService()
    now = datetime.now(UTC)
    t = await svc.create_task("u1", {"title": "A", "dueDate": now.replace(hour=12).isoformat()})
    tools = {tool.name: tool for tool in build_tools(_ctx(svc))}
    target = (now + timedelta(days=2)).date().isoformat()
    res = await tools["schedule_tasks"].ainvoke({"scope": "all_active", "targetDate": target})
    assert isinstance(res["proposed"], list)
    assert len(res["proposed"]) == 1
    assert res["proposed"][0]["id"] == t.id
    assert res["proposed"][0]["title"] == "A"
    assert "newDueDate" in res["proposed"][0]
    assert "message" in res


def test_schedule_tasks_spec() -> None:
    spec = _spec("schedule_tasks")
    assert spec.permission is ToolPermission.read


# ─── suggest_priorities ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_suggest_priorities_overdue_urgent() -> None:
    svc = StubTaskService()
    past = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    await svc.create_task("u1", {"title": "A", "dueDate": past, "priority": "low"})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["suggest_priorities"].ainvoke({"limit": 10})
    assert len(res["suggestions"]) == 1
    s = res["suggestions"][0]
    assert s["suggestedPriority"] == "urgent"
    assert s["currentPriority"] == "low"
    assert "reason" in s


def test_suggest_priorities_spec() -> None:
    spec = _spec("suggest_priorities")
    assert spec.permission is ToolPermission.read


# ─── estimate_duration ────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_estimate_duration_sums_minutes() -> None:
    svc = StubTaskService()
    a = await svc.create_task("u1", {"title": "A", "estimatedMinutes": 30})
    b = await svc.create_task("u1", {"title": "B", "estimatedMinutes": 90})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["estimate_duration"].ainvoke({"ids": [a.id, b.id]})
    assert res["totalMinutes"] == 120
    assert res["totalHours"] == 2.0
    assert len(res["estimates"]) == 2


@pytest.mark.asyncio
async def test_estimate_duration_null_minutes_treated_as_zero() -> None:
    svc = StubTaskService()
    a = await svc.create_task("u1", {"title": "A", "estimatedMinutes": None})
    tools = {t.name: t for t in build_tools(_ctx(svc))}
    res = await tools["estimate_duration"].ainvoke({"ids": [a.id]})
    assert res["totalMinutes"] == 0


def test_estimate_duration_spec() -> None:
    spec = _spec("estimate_duration")
    assert spec.permission is ToolPermission.read
