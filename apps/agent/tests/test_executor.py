"""Tests for the Executor port (executor.py).

Verifies the Executor orchestrates validate → progress → retry+timeout →
log → rollback, mirroring ``packages/shared/src/ai/executor/executor.ts``.
"""

from __future__ import annotations

import pytest

from agent.executor import Executor
from agent.permissions import DefaultPermissionManager, default_policy
from agent.retry import RetryManager
from agent.stub_task_service import StubTaskService
from agent.tools import ALL_TOOL_SPECS
from agent.tools.base import ToolContext
from agent.validator import Validator


def _executor() -> Executor:
    specs = {s.name: s for s in ALL_TOOL_SPECS}
    v = Validator(specs, DefaultPermissionManager(default_policy))
    return Executor(v, RetryManager())


def _ctx(svc: StubTaskService) -> ToolContext:
    return ToolContext(user_id="u1", service=svc, correlation_id="c")


@pytest.mark.asyncio
async def test_executor_runs_create_task() -> None:
    svc = StubTaskService()
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("create_task", {"title": "A"}, ctx, set())
    assert res.ok
    assert res.result["task"]["title"] == "A"


@pytest.mark.asyncio
async def test_executor_validation_failure() -> None:
    svc = StubTaskService()
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("create_task", {}, ctx, set())  # missing title
    assert not res.ok
    assert res.validation_errors


@pytest.mark.asyncio
async def test_executor_rollback_complete() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("complete_task", {"id": t.id}, ctx, set())
    assert res.ok
    assert res.rollback is not None
    await res.rollback()
    fetched = await svc.get_task("u1", t.id)
    assert fetched.status == "active"


@pytest.mark.asyncio
async def test_executor_emits_progress_events() -> None:
    svc = StubTaskService()
    ex = _executor()
    events: list[dict[str, object]] = []
    ctx = ToolContext(
        user_id="u1",
        service=svc,
        correlation_id="c",
        on_progress=lambda e: events.append(e),
    )
    res = await ex.execute("create_task", {"title": "A"}, ctx, set())
    assert res.ok
    stages = [str(e.get("stage")) for e in events]
    assert stages == ["validated", "executing", "success"]


@pytest.mark.asyncio
async def test_executor_records_tool_call() -> None:
    svc = StubTaskService()
    ex = _executor()
    ctx = _ctx(svc)
    await ex.execute("create_task", {"title": "A"}, ctx, set())
    calls = svc._store("u1").tool_calls  # type: ignore[attr-defined]
    assert len(calls) == 1
    assert calls[0].toolName == "create_task"
    assert calls[0].status.value == "success"


@pytest.mark.asyncio
async def test_executor_rollback_archive() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("archive_task", {"id": t.id}, ctx, set())
    assert res.ok
    assert res.rollback is not None
    await res.rollback()
    fetched = await svc.get_task("u1", t.id)
    assert fetched.status == "active"


@pytest.mark.asyncio
async def test_executor_rollback_uncomplete() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    await svc.complete_task("u1", t.id)
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("uncomplete_task", {"id": t.id}, ctx, set())
    assert res.ok
    assert res.rollback is not None
    await res.rollback()
    fetched = await svc.get_task("u1", t.id)
    assert fetched.status == "completed"


@pytest.mark.asyncio
async def test_executor_rollback_restore() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    await svc.archive_task("u1", t.id)
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("restore_task", {"id": t.id}, ctx, set())
    assert res.ok
    assert res.rollback is not None
    await res.rollback()
    fetched = await svc.get_task("u1", t.id)
    assert fetched.status == "archived"


@pytest.mark.asyncio
async def test_executor_no_rollback_for_read() -> None:
    svc = StubTaskService()
    await svc.create_task("u1", {"title": "A"})
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("get_tasks", {}, ctx, set())
    assert res.ok
    assert res.rollback is None


@pytest.mark.asyncio
async def test_executor_failure_on_missing_task() -> None:
    svc = StubTaskService()
    ex = _executor()
    ctx = _ctx(svc)
    res = await ex.execute("complete_task", {"id": "t_missing"}, ctx, set())
    assert not res.ok
    assert res.error
