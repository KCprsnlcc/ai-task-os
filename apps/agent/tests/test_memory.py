"""Tests for the MemoryManager port (memory.py)."""

from __future__ import annotations

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from agent.memory import MemoryManager
from agent.schemas.domain import (
    Message,
    MessageRole,
    ToolCall,
    ToolCallStatus,
    UserPreferences,
)


def _msg(i: int, role: MessageRole = MessageRole.user, content: str = "x" * 100) -> Message:
    return Message(
        id=str(i),
        conversationId="c",
        role=role,
        content=content,
        createdAt="t",
    )


@pytest.mark.asyncio
async def test_compaction_summarises_old_messages() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return "summary of " + str(len(msgs))

    mm = MemoryManager(StubSummariser())
    mm.load_history([_msg(i) for i in range(100)])
    # Force compaction by lowering budget in the test via monkeypatching estimate
    did = await mm.compact_if_needed(budget_tokens=1)
    assert did is True
    snap = mm.snapshot("sys")
    assert "summary of" in (snap.long_context_summary or "")


@pytest.mark.asyncio
async def test_no_compaction_under_budget() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return "should not be called"

    mm = MemoryManager(StubSummariser())
    mm.load_history([_msg(0, content="short")])
    did = await mm.compact_if_needed()
    assert did is False
    assert mm.snapshot("sys").long_context_summary is None


@pytest.mark.asyncio
async def test_compaction_keeps_most_recent_25_percent() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return f"summarised {len(msgs)}"

    mm = MemoryManager(StubSummariser())
    mm.load_history([_msg(i) for i in range(100)])
    await mm.compact_if_needed(budget_tokens=1)
    # 25% of 100 = 25 kept
    snap = mm.snapshot("sys")
    assert len(snap.messages) == 25


@pytest.mark.asyncio
async def test_compaction_appends_to_existing_summary() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return f"chunk {len(msgs)}"

    mm = MemoryManager(StubSummariser())
    mm.load_history([_msg(i) for i in range(100)])
    await mm.compact_if_needed(budget_tokens=1)
    first = mm.snapshot("sys").long_context_summary
    assert first is not None
    # Reload and compact again to append
    mm.load_history([_msg(i) for i in range(100)])
    await mm.compact_if_needed(budget_tokens=1)
    second = mm.snapshot("sys").long_context_summary
    assert second is not None
    assert first in second
    assert "\n\n" in second


def test_load_history_copies() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    src = [_msg(0), _msg(1)]
    mm.load_history(src)
    src.append(_msg(2))
    assert len(mm.snapshot("sys").messages) == 2


def test_append_message() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    mm.append_message(_msg(0, role=MessageRole.user, content="hi"))
    mm.append_message(_msg(1, role=MessageRole.assistant, content="hello"))
    snap = mm.snapshot("sys")
    assert len(snap.messages) == 2
    assert isinstance(snap.messages[0], HumanMessage)
    assert isinstance(snap.messages[1], AIMessage)


def test_set_application_merges_patch() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    # Default application state
    snap0 = mm.snapshot("sys")
    assert snap0.application.currentScreen == "today"
    assert snap0.application.selectedTaskId is None
    # Partial patch merges with defaults
    mm.set_application(currentScreen="inbox", selectedTaskId="t1")
    snap = mm.snapshot("sys")
    assert snap.application.currentScreen == "inbox"
    assert snap.application.selectedTaskId == "t1"
    # Untouched field keeps its default
    assert snap.application.currentFilters == {}


def test_record_tool_call_caps_at_20() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    for i in range(25):
        mm.record_tool_call(
            ToolCall(
                id=str(i),
                toolName="get_tasks",
                arguments={},
                status=ToolCallStatus.success,
                correlationId="c",
                startedAt="t",
            )
        )
    snap = mm.snapshot("sys")
    assert len(snap.recent_tool_calls) == 20


def test_record_failed_tool_call_records_error() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    mm.record_tool_call(
        ToolCall(
            id="1",
            toolName="delete_task",
            arguments={},
            status=ToolCallStatus.failed,
            error="boom",
            correlationId="c",
            startedAt="t",
        )
    )
    snap = mm.snapshot("sys")
    assert snap.recent_errors == ["boom"]


def test_record_failed_tool_call_errors_cap_at_10() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    for i in range(15):
        mm.record_tool_call(
            ToolCall(
                id=str(i),
                toolName="delete_task",
                arguments={},
                status=ToolCallStatus.failed,
                error=f"err{i}",
                correlationId="c",
                startedAt="t",
            )
        )
    snap = mm.snapshot("sys")
    assert len(snap.recent_errors) == 10
    assert snap.recent_errors[0] == "err5"


def test_set_preferences() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    prefs = UserPreferences(userId="u1")
    mm.set_preferences(prefs)
    snap = mm.snapshot("sys")
    assert snap.preferences is not None
    assert snap.preferences.userId == "u1"


def test_reset_clears_except_preferences() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    mm.append_message(_msg(0))
    mm.record_tool_call(
        ToolCall(
            id="1",
            toolName="get_tasks",
            arguments={},
            status=ToolCallStatus.failed,
            error="boom",
            correlationId="c",
            startedAt="t",
        )
    )
    prefs = UserPreferences(userId="u1")
    mm.set_preferences(prefs)
    mm.reset()
    snap = mm.snapshot("sys")
    assert snap.messages == []
    assert snap.recent_tool_calls == []
    assert snap.recent_errors == []
    assert snap.long_context_summary is None
    assert snap.preferences is not None


def test_estimate_tokens() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    # 4 chars per token -> 40 chars = 10 tokens
    mm.append_message(_msg(0, content="x" * 40))
    assert mm.estimate_tokens() == 10


def test_snapshot_system_prompt_passed_through() -> None:
    class StubSummariser:
        async def summarise(self, msgs: list[Message]) -> str:
            return ""

    mm = MemoryManager(StubSummariser())
    snap = mm.snapshot("my system prompt")
    assert snap.system == "my system prompt"
