"""Tests for the LangGraph StateGraph (agent/graph.py).

Verifies the agentic loop mirrors the TS Dispatcher, including the critical
parity quirk: the terminal ``done`` SSE event is emitted on no-tool-calls /
all-failed / all-duplicate breaks, but NOT on ``maxTurns`` exhaustion.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import StructuredTool
from pydantic import Field
from typing_extensions import override

from agent.formatter import OUT_OF_SCOPE_MESSAGE
from agent.graph import run_graph
from agent.llm import MockLLM
from agent.sse_emitter import SSEEventEmitter
from agent.stub_task_service import StubTaskService


def _event_types(events: list[str]) -> list[str]:
    """Extract the ``type`` field from each SSE frame (``data: <json>\\n\\n``)."""
    types: list[str] = []
    for frame in events:
        if not frame.startswith("data:"):
            continue
        body = frame[len("data:") :].strip()
        try:
            obj = json.loads(body)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and "type" in obj:
            types.append(str(obj["type"]))
    return types


@pytest.mark.asyncio
async def test_graph_create_task_emits_paused_tool_resumed_done_result() -> None:
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Test")
    llm = MockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(
        llm,
        "u1",
        conv.id,
        "Create a task to finish my proposal tomorrow at 3 PM",
        svc,
        em,
    )
    types = _event_types(events)
    # Must contain paused, tool, resumed, done, result.
    assert "paused" in types
    assert "tool" in types
    assert "resumed" in types
    assert "done" in types
    assert "result" in types
    assert res.assistant_text
    tasks = await svc.get_tasks("u1")
    assert len(tasks) == 1


@pytest.mark.asyncio
async def test_graph_out_of_scope_returns_friendly_message() -> None:
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "T")
    llm = MockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(llm, "u1", conv.id, "hello", svc, em)
    assert res.assistant_text == OUT_OF_SCOPE_MESSAGE


class _LoopingMockLLM(BaseChatModel):
    """A mock chat model that always emits a (varying) tool call so the loop
    hits ``max_turns`` without ever producing a final answer.

    Each turn emits a ``search_tasks`` call with a unique query so the
    duplicate-detection set never trips and the tool always succeeds — forcing
    the loop to run until ``turns >= max_turns``.
    """

    model: str = Field(default="mock/looping")
    _turn: int = 0

    @property
    def _llm_type(self) -> str:
        return "mock-looping"

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        self._turn += 1
        query = f"turn{self._turn}"
        tool_calls: list[dict[str, Any]] = [
            {"id": f"call_{self._turn}", "name": "search_tasks", "args": {"query": query}}
        ]
        msg = AIMessage(
            content="",
            tool_calls=tool_calls,
            response_metadata={
                "model": self.model,
                "finish_reason": "tool_calls",
                "usage": {
                    "prompt_tokens": 4,
                    "completion_tokens": 8,
                    "total_tokens": 12,
                },
            },
        )
        gen = ChatGeneration(message=msg, generation_info=msg.response_metadata)
        return ChatResult(generations=[gen])

    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(list(input))
            return result.generations[0].message  # type: ignore[no-any-return]
        return super().invoke(input, config=config, **kwargs)  # type: ignore[no-any-return]


@pytest.mark.asyncio
async def test_graph_max_turns_no_done_event() -> None:
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Loop")
    llm = _LoopingMockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(llm, "u1", conv.id, "keep searching", svc, em, max_turns=3)
    types = _event_types(events)
    # The loop ran tool calls every turn and hit max_turns → no `done` event.
    assert "done" not in types
    # `result` is always emitted by finalize.
    assert "result" in types
    # The loop should have run exactly max_turns turns.
    assert res.turns == 3
    # Tool events should have fired (validated/executing/success) each turn.
    assert "tool" in types
    assert "resumed" in types


class _BindToolsAwareMockLLM(BaseChatModel):
    """A mock chat model that emits ``tool_calls`` ONLY when tools are bound.

    Simulates a real LLM: ``bind_tools`` stores the tool schemas, and the
    model emits a ``create_task`` tool call on the first turn (using the first
    bound tool's name) and a final prose response on the second turn (after
    tool results are in the message history). Without ``bind_tools`` being
    called, ``_bound_tools`` is empty and the model emits no tool calls —
    exactly mirroring how a real OpenRouter LLM behaves when tools aren't
    bound.
    """

    model: str = Field(default="mock/bindtools-aware")
    _bound_tools: list[Any] = []
    _turn: int = 0

    @property
    def _llm_type(self) -> str:
        return "bindtools-aware"

    def bind_tools(self, tools: list[StructuredTool], **kwargs: Any) -> BaseChatModel:
        # Return a new instance with tools bound, so the original is unchanged.
        obj = _BindToolsAwareMockLLM()
        obj._bound_tools = list(tools)
        return obj

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        self._turn += 1
        had_tool_results = any(getattr(m, "type", "") == "tool" for m in messages)

        if self._bound_tools and not had_tool_results:
            # First turn with tools bound → emit a create_task tool call.
            tool_name = self._bound_tools[0].name
            tool_calls = [
                {"id": "call_bind_1", "name": tool_name, "args": {"title": "Bound tool task"}}
            ]
            msg = AIMessage(
                content="",
                tool_calls=tool_calls,
                response_metadata={
                    "model": self.model,
                    "finish_reason": "tool_calls",
                    "usage": {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18},
                },
            )
        else:
            # Second turn (after tool results) OR no tools bound → final prose.
            content = "Done — created the task." if self._bound_tools else "I can't do that."
            msg = AIMessage(
                content=content,
                response_metadata={
                    "model": self.model,
                    "finish_reason": "stop",
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                },
            )
        gen = ChatGeneration(message=msg, generation_info=msg.response_metadata)
        return ChatResult(generations=[gen])

    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(list(input))
            return result.generations[0].message  # type: ignore[no-any-return]
        return super().invoke(input, config=config, **kwargs)  # type: ignore[no-any-return]


@pytest.mark.asyncio
async def test_graph_bind_tools_drives_crud() -> None:
    """A bind_tools-aware LLM must drive a create_task tool call through the graph.

    This is the regression test for the CRUD bug: before the fix, ``run_graph``
    never called ``bind_tools``, so a real-LLM-style mock emitted no tool_calls
    and CRUD silently no-oped. With the fix, ``run_graph`` binds the tool
    catalogue and the model emits a ``create_task`` call.
    """
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "BindTools")
    llm = _BindToolsAwareMockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(llm, "u1", conv.id, "create a task", svc, em)

    types = _event_types(events)
    # The tool must have executed: paused → tool → resumed → done.
    assert "paused" in types, "expected paused event (tool call was emitted)"
    assert "tool" in types, "expected tool event (tool executed)"
    assert "resumed" in types
    assert "done" in types
    # A task must have been created in the service.
    tasks = await svc.get_tasks("u1")
    assert len(tasks) == 1
    assert tasks[0].title == "Bound tool task"
    # The assistant text must be the final prose, not the no-tool fallback.
    assert res.assistant_text == "Done — created the task."


@pytest.mark.asyncio
async def test_graph_emits_thinking_before_text() -> None:
    """The ``think`` node emits a ``thinking`` SSE event before ``text`` deltas."""
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Think")
    llm = MockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    await run_graph(
        llm,
        "u1",
        conv.id,
        "Create a task to finish my proposal tomorrow at 3 PM",
        svc,
        em,
    )
    types = _event_types(events)
    # The thinking event must be present and appear before any text event.
    assert "thinking" in types
    first_thinking = types.index("thinking")
    if "text" in types:
        first_text = types.index("text")
        assert first_thinking < first_text, "thinking must be emitted before text"
    # The thinking content should mention reasoning about creating a task.
    thinking_events = [
        json.loads(f[len("data:") :].strip())
        for f in events
        if f.startswith("data:") and '"thinking"' in f
    ]
    assert any("create" in str(e.get("delta", "")).lower() for e in thinking_events)


@pytest.mark.asyncio
async def test_graph_emits_suggestions_after_result() -> None:
    """The graph must emit a `suggestions` event after `result` for any run.

    The MockLLM's invoke is used by generate_suggestions too; since the mock
    returns a final prose response (no tool_calls) for non-tool input, the
    suggestions call will get a non-JSON string → generate_suggestions returns
    None → no suggestions event. To force a suggestions event, we wrap the
    MockLLM so that calls with a SystemMessage whose content mentions
    "suggestion generator" return valid JSON.
    """
    from langchain_core.messages import AIMessage, SystemMessage

    from agent.llm import MockLLM

    class _SuggestionsMockLLM(MockLLM):
        """MockLLM that returns valid suggestions JSON when prompted by the
        suggestions generator (detected via a SystemMessage containing the
        prompt marker), otherwise delegates to the normal MockLLM behaviour.
        """

        def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
            if isinstance(input, list):
                has_suggestion_prompt = any(
                    isinstance(m, SystemMessage)
                    and "suggestion generator" in (m.content if isinstance(m.content, str) else "")
                    for m in input
                )
                if has_suggestion_prompt:
                    return AIMessage(
                        content='{"mode": "single", "items": ["high", "medium", "low"]}'
                    )
            return super().invoke(input, config=config, **kwargs)

    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Test")
    llm = _SuggestionsMockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    await run_graph(llm, "u1", conv.id, "hello", svc, em)
    types = _event_types(events)
    # `result` must come before `suggestions`.
    assert "result" in types
    assert "suggestions" in types
    assert types.index("result") < types.index("suggestions")
    # Verify the suggestions payload.
    sugg_frame = next(f for f in events if '"type":"suggestions"' in f)
    body = json.loads(sugg_frame.removeprefix("data: ").strip())
    assert body["mode"] == "single"
    assert body["items"] == ["high", "medium", "low"]


@pytest.mark.asyncio
async def test_graph_no_suggestions_event_when_generation_fails() -> None:
    """When generate_suggestions returns None (e.g. MockLLM returns non-JSON),
    no `suggestions` event is emitted. The run still succeeds.
    """
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Test")
    llm = MockLLM()  # returns prose, not JSON → generate_suggestions returns None
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    await run_graph(llm, "u1", conv.id, "hello", svc, em)
    types = _event_types(events)
    assert "result" in types
    assert "suggestions" not in types
