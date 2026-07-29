"""Tests for the ContextBuilder port (context.py)."""

from __future__ import annotations

import json

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage

from agent.context import ContextBuilder
from agent.memory import ApplicationMemory, MemorySnapshot
from agent.schemas.domain import MessageRole, ToolCall, ToolCallStatus, UserPreferences


def _snapshot(
    *,
    system: str = "SYS",
    long_context_summary: str | None = None,
    messages: list[BaseMessage] | None = None,
    application: ApplicationMemory | None = None,
    recent_tool_calls: list[ToolCall] | None = None,
    recent_errors: list[str] | None = None,
    preferences: UserPreferences | None = None,
) -> MemorySnapshot:
    return MemorySnapshot(
        system=system,
        long_context_summary=long_context_summary,
        messages=messages or [],
        application=application or ApplicationMemory(),
        recent_tool_calls=recent_tool_calls or [],
        recent_errors=recent_errors or [],
        preferences=preferences,
    )


def test_build_starts_with_system_message() -> None:
    cb = ContextBuilder()
    out = cb.build(_snapshot(system="my prompt"))
    assert isinstance(out[0], SystemMessage)
    assert out[0].content.startswith("my prompt")


def test_build_appends_messages_after_system() -> None:
    cb = ContextBuilder()
    msgs = [HumanMessage(content="hi"), AIMessage(content="hello")]
    out = cb.build(_snapshot(messages=msgs))
    assert out[1:] == msgs
    assert len(out) == 3


def test_build_includes_long_context_summary() -> None:
    cb = ContextBuilder()
    out = cb.build(_snapshot(long_context_summary="we talked about tasks"))
    assert "## Prior conversation summary" in out[0].content
    assert "we talked about tasks" in out[0].content


def test_build_includes_application_state() -> None:
    cb = ContextBuilder()
    app = ApplicationMemory(currentScreen="inbox", selectedTaskId="t1")
    out = cb.build(_snapshot(application=app))
    sys = out[0].content
    assert "## Current application state" in sys
    assert "Current screen: inbox" in sys
    assert "Selected task id: t1" in sys


def test_build_includes_active_filters() -> None:
    cb = ContextBuilder()
    app = ApplicationMemory(currentFilters={"status": "active"})
    out = cb.build(_snapshot(application=app))
    sys = out[0].content
    assert "Active filters: " + json.dumps({"status": "active"}) in sys


def test_build_includes_recent_tool_calls() -> None:
    cb = ContextBuilder()
    call = ToolCall(
        id="1",
        toolName="get_tasks",
        arguments={"status": "active"},
        status=ToolCallStatus.success,
        correlationId="c",
        startedAt="t",
    )
    out = cb.build(_snapshot(recent_tool_calls=[call]))
    sys = out[0].content
    assert "Recent tool calls:" in sys
    assert "get_tasks(" in sys
    assert "success" in sys


def test_build_includes_recent_errors() -> None:
    cb = ContextBuilder()
    out = cb.build(_snapshot(recent_errors=["boom", "crash"]))
    sys = out[0].content
    assert "## Recent errors to avoid repeating" in sys
    assert "- boom" in sys
    assert "- crash" in sys


def test_build_includes_preferences() -> None:
    cb = ContextBuilder()
    prefs = UserPreferences(userId="u1")
    out = cb.build(_snapshot(preferences=prefs))
    sys = out[0].content
    assert "## User preferences" in sys
    assert "Theme: system" in sys
    assert "Default priority: medium" in sys
    assert "Default view: today" in sys


def test_build_omits_empty_sections() -> None:
    cb = ContextBuilder()
    out = cb.build(_snapshot())
    sys = out[0].content
    assert "Prior conversation summary" not in sys
    assert "Recent errors" not in sys
    assert "User preferences" not in sys
    assert "Current application state" in sys  # always rendered


def test_build_converts_domain_messages() -> None:
    """ContextBuilder accepts a snapshot whose messages are already BaseMessage."""
    cb = ContextBuilder()
    msgs = [HumanMessage(content="hello")]
    out = cb.build(_snapshot(messages=msgs))
    assert isinstance(out[1], HumanMessage)
    assert out[1].content == "hello"


def test_message_role_conversion_in_memory_snapshot() -> None:
    """MemoryManager.snapshot converts Message domain objects to BaseMessage."""
    from agent.memory import MemoryManager
    from agent.schemas.domain import Message

    class Stub:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(Stub())
    mm.append_message(
        Message(
            id="1",
            conversationId="c",
            role=MessageRole.user,
            content="hi",
            createdAt="t",
        )
    )
    mm.append_message(
        Message(
            id="2",
            conversationId="c",
            role=MessageRole.assistant,
            content="hello",
            createdAt="t",
        )
    )
    snap = mm.snapshot("sys")
    assert isinstance(snap.messages[0], HumanMessage)
    assert isinstance(snap.messages[1], AIMessage)
