import pytest

from agent.stub_task_service import StubTaskService


@pytest.mark.asyncio
async def test_create_and_get_task() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "Write plan"})
    assert t.title == "Write plan"
    fetched = await svc.get_task("u1", t.id)
    assert fetched is not None
    assert fetched.id == t.id


@pytest.mark.asyncio
async def test_get_task_isolates_users() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    assert await svc.get_task("u2", t.id) is None


@pytest.mark.asyncio
async def test_complete_task_sets_completed_at() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    done = await svc.complete_task("u1", t.id)
    assert done.status == "completed"
    assert done.completedAt is not None


@pytest.mark.asyncio
async def test_bulk_complete_returns_count() -> None:
    svc = StubTaskService()
    a = await svc.create_task("u1", {"title": "A"})
    b = await svc.create_task("u1", {"title": "B"})
    res = await svc.bulk_complete("u1", [a.id, b.id])
    assert res["updated"] == 2
