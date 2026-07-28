import pytest
from fastapi.testclient import TestClient

import agent.main as main_module
from agent.config import Settings
from agent.stub_task_service import StubTaskService


def test_health(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def _stub_service(_s: Settings) -> StubTaskService:
    """Test-only factory returning an in-memory TaskService."""
    return StubTaskService()


def test_agent_run_streams_sse(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    # Patch auth to bypass (test mode) and service to StubTaskService. The LLM
    # defaults to MockLLM (no OpenRouter key in the test env).
    monkeypatch.setenv("TUSK_AGENT_TRUST_EDGE", "1")
    monkeypatch.setattr(main_module, "_build_service", _stub_service)
    res = client.post(
        "/agent/run",
        json={"conversationId": "c1", "message": "hello"},
        headers={"x-tusk-user-id": "u1"},
    )
    assert res.status_code == 200
    assert "text/event-stream" in res.headers["content-type"]
    body = res.text
    # Verify the exact SSE wire format: ``data: <json>\n\n`` (double newline).
    # The result frame is the terminal event; its JSON body carries additional
    # fields beyond ``type``, so we assert the frame is present and that frames
    # are terminated by a double newline (``}\n\n``) — the single-newline
    # output that a stripped-string yield would produce must not appear.
    assert 'data: {"type":"result"' in body
    assert "}\n\n" in body
