"""LangGraph StateGraph mirroring the TS Dispatcher agentic loop.

Architecture
------------
This is the central orchestration module: it composes every harness module
(LLM, memory, context, parser, validator, executor, recovery, formatter, SSE
emitter) into the agent execution flow, expressed as a LangGraph
``StateGraph``. The graph topology mirrors the TS ``Dispatcher.dispatch`` loop
1:1:

    START
      → init            (load history, persist user msg, seed memory, gen corr id)
      → think           (chain-of-thought reasoning, emit thinking SSE event)
      → call_model      (build context, call LLM, stream text deltas, emit paused)
      → should_continue (conditional edge):
            no tool calls  → emit `done` → finalize
            has tool calls → execute_tools
      → execute_tools   (per-call parse/dup/validate/execute with tool events):
            all-failed    → emit `done` → finalize
            all-duplicate → emit `done` → finalize
            turns >= max_turns → finalize (NO `done` — parity quirk)
            else          → emit `resumed` → call_model (loop)
      → finalize         (format final text, persist final msg, emit `result`)
      → generate_suggestions (best-effort LLM call, emit `suggestions` chips)
    END

The CRITICAL parity quirk with the TS Dispatcher: the terminal ``done`` SSE
event is emitted on no-tool-calls / all-failed / all-duplicate breaks, but NOT
on ``maxTurns`` exhaustion. The max-turns check lives on the edge after
``execute_tools`` (not after ``call_model``) so that the final turn's tools
still execute before the loop exits, matching the TS ``while (turns < maxTurns)``
semantics exactly.

Per-run dependencies (the LLM, the TaskService, the SSE emitter, the user/conversation
ids) are captured in node closures so the graph is fully wired for a single
dispatch. ``run_graph`` is the high-level entry point that constructs all
harness modules, builds the graph, compiles it with a checkpointer, and drives
it to completion via ``astream``.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import time
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.runnables.config import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from typing_extensions import TypedDict

from agent.context import ContextBuilder
from agent.error_recovery import ErrorRecovery
from agent.error_recovery import ExecutionResult as RecoveryExecutionResult
from agent.executor import (
    ExecutionFailure,
    ExecutionResult,
    ExecutionSuccess,
    Executor,
)
from agent.formatter import ResponseFormatter
from agent.memory import MemoryManager
from agent.parser import ParsedToolCall, parse_response
from agent.permissions import DefaultPermissionManager, default_policy
from agent.prompts import build_system_prompt
from agent.retry import RetryManager
from agent.schemas.domain import Message, MessageRole
from agent.sse_emitter import SSEEventEmitter, ToolStatus
from agent.suggestions import generate_suggestions
from agent.task_service import TaskService
from agent.tools import ALL_TOOL_SPECS
from agent.tools.base import ToolSpec, build_tools
from agent.validator import ToolSpec as ValidatorToolSpec
from agent.validator import Validator

#: Default turn cap for the agentic loop (mirrors the TS default of 4, raised for
#: the Python agent's broader tool surface).
DEFAULT_MAX_TURNS = 10


# ---------------------------------------------------------------------------
# AgentState + DispatchResult.
# ---------------------------------------------------------------------------


class AgentState(TypedDict, total=False):
    """Mutable state flowing through the LangGraph nodes.

    All fields are JSON/pickle-serialisable so the Postgres checkpointer can
    persist them between runs. Accumulated lists (``tool_calls``,
    ``execution_results``, ``seen_keys``) are replaced wholesale by the node
    that appends to them (LangGraph's default replace reducer).
    """

    # ─── run identity ────────────────────────────────────────────────────────
    user_text: str
    correlation_id: str

    # ─── loop counters / accumulators ────────────────────────────────────────
    turns: int
    streamed_text: str  # accumulated text deltas (the TS StreamingManager buffer)
    assistant_text: str  # last non-empty model prose (pre-formatter)
    last_tool_calls: list[ParsedToolCall]  # parsed calls from the most recent turn
    seen_keys: list[str]  # cross-turn duplicate-detection keys
    tool_calls: list[dict[str, Any]]  # accumulated ToolCall records (for result)
    execution_results: list[dict[str, Any]]  # accumulated results (for formatter)
    thinking: str  # accumulated chain-of-thought reasoning text

    # ─── telemetry ───────────────────────────────────────────────────────────
    prompt_tokens: int
    completion_tokens: int
    model: str

    # ─── control flow ────────────────────────────────────────────────────────
    break_reason: str  # "" | "done" | "finalized"


@dataclass
class DispatchResult:
    """Final result of a dispatch, mirroring the TS ``DispatchResult``."""

    assistant_text: str
    tool_calls: list[dict[str, Any]]
    execution_results: list[dict[str, Any]]
    correlation_id: str
    turns: int
    model: str
    prompt_token_count: int = 0
    completion_token_count: int = 0
    total_token_count: int = 0
    estimated_cost_usd: float = 0.0


# ---------------------------------------------------------------------------
# Wired dependencies captured by the node closures.
# ---------------------------------------------------------------------------


@dataclass
class GraphDeps:
    """All dependencies a graph run needs, captured by the node closures.

    Bundling these into a dataclass keeps ``build_graph`` signature stable and
    makes the wiring explicit. Per-run values (``user_id``, ``conversation_id``,
    ``service``, ``emitter``, ``correlation_id``) are set here before building.
    """

    llm: BaseChatModel
    tool_specs: Sequence[ToolSpec]
    memory: MemoryManager
    context: ContextBuilder
    executor: Executor
    recovery: ErrorRecovery
    formatter: ResponseFormatter
    service: TaskService
    emitter: SSEEventEmitter
    user_id: str
    conversation_id: str
    correlation_id: str
    max_turns: int = DEFAULT_MAX_TURNS
    # LLM with tools bound via ``bind_tools``, built once in ``run_graph``. The
    # ``call_model`` node invokes this so the model can emit structured
    # ``tool_calls``. ``None`` for MockLLM (which emits tool_calls directly) or
    # if binding failed — ``_call_model_node`` falls back to ``llm`` in that case.
    bound_llm: BaseChatModel | None = None


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{int(time.time() * 1000)}_{_short_rand()}"


def _short_rand() -> str:
    import secrets

    return secrets.token_hex(3)


def _estimate_cost_usd(prompt_tokens: int, completion_tokens: int) -> float:
    """Rough cost estimate mirroring the TS ``estimateCostUsd``.

    Uses the GPT-4o-mini pricing ($0.15/1M prompt, $0.60/1M completion) as a
    conservative placeholder; the TS telemetry module uses the same rates.
    """
    return round((prompt_tokens * 0.15 + completion_tokens * 0.60) / 1_000_000, 6)


# ---------------------------------------------------------------------------
# Node implementations.
# ---------------------------------------------------------------------------


async def _init_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Load history, persist the user message, seed memory, gen correlation id."""
    # Load any persisted history for this conversation into memory.
    try:
        history = await deps.service.list_messages(deps.user_id, deps.conversation_id)
    except Exception:
        history = []
    deps.memory.load_history(list(history))

    # Persist the user message into memory + the service (best-effort).
    user_message = Message(
        id=_new_id("m"),
        conversationId=deps.conversation_id,
        role=MessageRole.user,
        content=state["user_text"],
        toolCalls=[],
        createdAt=_now_iso(),
    )
    deps.memory.append_message(user_message)
    with contextlib.suppress(Exception):
        await deps.service.append_message(
            deps.user_id,
            {
                "conversationId": deps.conversation_id,
                "role": "user",
                "content": state["user_text"],
                "toolCalls": [],
            },
        )

    return {
        "correlation_id": deps.correlation_id,
        "turns": 0,
        "streamed_text": "",
        "assistant_text": "",
        "last_tool_calls": [],
        "seen_keys": [],
        "tool_calls": [],
        "execution_results": [],
        "thinking": "",
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "model": _llm_model(deps.llm),
        "break_reason": "",
    }


async def _think_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Chain-of-thought reasoning step — runs before ``call_model`` each turn.

    Produces a brief reasoning about the current state and what the agent
    plans to do next, then streams it as ``thinking`` SSE events word-by-word
    so the UI renders the reasoning in real time (like watching someone type).

    For the MockLLM, reasoning is generated deterministically from the user
    text and conversation state, then chunked into word-level deltas with
    small delays to simulate streaming. For real LLMs, ``astream`` is used
    to get true token-by-token streaming from the model.

    This node does NOT affect the agentic loop logic — it only enriches the
    SSE stream with reasoning. The ``call_model`` node runs immediately after.
    """
    user_text = state.get("user_text", "")
    turns = state.get("turns", 0)
    had_tools = turns > 0
    prev_thinking = state.get("thinking", "")

    reasoning_text = await _stream_reasoning(deps, user_text, had_tools, state)

    return {"thinking": prev_thinking + reasoning_text}


async def _stream_reasoning(
    deps: GraphDeps, user_text: str, had_tools: bool, state: AgentState
) -> str:
    """Stream reasoning word-by-word, emitting ``thinking`` SSE events as we go.

    Returns the full reasoning text after streaming is complete.
    """
    llm = deps.llm
    is_mock = getattr(llm, "_llm_type", "") == "mock" or not hasattr(llm, "astream")

    if is_mock:
        # Deterministic reasoning — chunk into word-level deltas with delays.
        full = _mock_reasoning(user_text, had_tools, state)
        if not full:
            return ""
        # Split into word-level chunks, preserving spaces.
        chunks = _split_into_chunks(full)
        for chunk in chunks:
            deps.emitter.emit_thinking(chunk)
            await asyncio.sleep(0.02)  # 20ms per chunk — visible but fast
        return full

    # Real LLM — use astream for true token-by-token streaming.
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            from langchain_core.messages import BaseMessageChunk, HumanMessage, SystemMessage

            system = SystemMessage(
                content=(
                    "You are an AI task management assistant. Before acting, "
                    "briefly reason about what the user wants and what you plan "
                    "to do. Keep it to 2-3 sentences. Do not mention tools by name."
                )
            )
            human = HumanMessage(content=user_text)
            full_text = ""
            astream = cast("AsyncIterator[BaseMessageChunk]", llm.astream([system, human]))
            async for delta_chunk in astream:
                delta = delta_chunk.content if isinstance(delta_chunk.content, str) else ""
                if delta:
                    deps.emitter.emit_thinking(delta)
                    full_text += delta
            return full_text.strip()
        except Exception:
            return ""


def _split_into_chunks(text: str, words_per_chunk: int = 2) -> list[str]:
    """Split text into small chunks for simulated streaming.

    Groups ``words_per_chunk`` words together (preserving trailing spaces) so
    each SSE delta is a natural reading unit rather than a single character.
    """
    parts: list[str] = []
    words = text.split(" ")
    i = 0
    while i < len(words):
        group = words[i : i + words_per_chunk]
        chunk = " ".join(group)
        # Add trailing space if this isn't the last group.
        if i + words_per_chunk < len(words):
            chunk += " "
        parts.append(chunk)
        i += words_per_chunk
    return parts


def _mock_reasoning(user_text: str, had_tools: bool, state: AgentState) -> str:
    """Deterministic reasoning for the MockLLM — matches intent patterns."""
    text = user_text.lower().strip()

    if not had_tools:
        # First turn — reason about what the user wants.
        if re.search(r"create (?:a )?(?:task|todo)", text) and "delete" not in text:
            return (
                "The user wants to create a new task. I'll parse the title and "
                "any due date from their request, then call create_task with the "
                "appropriate arguments."
            )
        if "delete" in text and "completed" in text:
            return (
                "The user wants to delete all completed tasks. I'll first fetch "
                "completed tasks with get_tasks, then use bulk_delete to remove "
                "them all at once."
            )
        if re.search(r"summar|what should i|this week", text):
            return (
                "The user wants a summary of their tasks for this week. I'll "
                "call summarize_tasks with the this_week scope to get an "
                "overview of what's due."
            )
        if re.search(r"today|what'?s due|upcoming", text):
            return (
                "The user wants to see what's due today. I'll fetch active "
                "tasks sorted by due date."
            )
        if re.search(r"show|list|see", text) and re.search(r"urgent|high priority", text):
            return (
                "The user wants to see urgent tasks. I'll filter tasks by "
                "priority to show what needs immediate attention."
            )
        if re.search(r"mark.*completed", text):
            return (
                "The user wants to mark tasks as completed. I'll search for "
                "the relevant tasks first, then update their status."
            )
        if re.search(r"reschedule|move", text):
            return (
                "The user wants to reschedule tasks. I'll identify the target "
                "date and use schedule_tasks to move them."
            )
        # Out of scope or greeting
        if text.strip() == "" or text in ("hello", "hi", "hey"):
            return "The user is greeting me. I'll respond with a friendly greeting."
        return (
            "This request seems outside my task management scope. I'll respond "
            "with a friendly explanation of what I can help with."
        )

    # After tools executed — reason about results.
    results = state.get("execution_results", [])
    if results:
        last_result = results[-1]
        if isinstance(last_result, dict) and last_result.get("ok"):
            return (
                "The tool executed successfully. I'll now provide a concise "
                "summary of what was accomplished."
            )
        if isinstance(last_result, dict) and not last_result.get("ok"):
            return (
                "The tool encountered an error. I'll report the failure to the "
                "user and suggest next steps."
            )
    return "I've completed the requested actions. Let me summarize the results."


async def _call_model_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Build context, call the LLM, stream text deltas, emit paused on tool calls."""
    await deps.memory.compact_if_needed()

    system_prompt = build_system_prompt(deps.tool_specs)
    snapshot = deps.memory.snapshot(system_prompt)
    messages: list[BaseMessage] = deps.context.build(snapshot)

    # Use the tool-bound LLM when available so the model can emit structured
    # ``tool_calls``. Falls back to the unbound LLM for MockLLM (which emits
    # tool_calls directly) or if binding was skipped/failed.
    response = (deps.bound_llm or deps.llm).invoke(messages)
    ai_message = (
        response if isinstance(response, AIMessage) else AIMessage(content=str(response.content))
    )

    parsed = parse_response(ai_message)

    # Stream text deltas (the TS StreamingManager.pushDelta path). For the
    # MockLLM there is no real streaming; the full content is emitted as one
    # delta. For a streaming ChatOpenAI this would be replaced by an astream
    # loop in a future enhancement — the wire contract is identical.
    content = parsed.content
    streamed = state.get("streamed_text", "")
    if content:
        deps.emitter.emit_text(content)
        streamed += content

    # Accumulate token usage from the model's response metadata.
    usage = ai_message.response_metadata.get("usage") or {}
    prompt_tokens = state.get("prompt_tokens", 0) + int(usage.get("prompt_tokens", 0) or 0)
    completion_tokens = state.get("completion_tokens", 0) + int(
        usage.get("completion_tokens", 0) or 0
    )
    model = str(ai_message.response_metadata.get("model") or _llm_model(deps.llm))

    # Keep the last non-empty model prose as the running assistant text.
    assistant_text = parsed.content if parsed.content else state.get("assistant_text", "")

    # Persist the assistant message that requested tool calls (mirrors TS).
    if parsed.tool_calls:
        deps.emitter.emit_paused()
        assistant_msg = Message(
            id=_new_id("m"),
            conversationId=deps.conversation_id,
            role=MessageRole.assistant,
            content=parsed.content,
            toolCalls=[c.id for c in parsed.tool_calls],
            createdAt=_now_iso(),
        )
        deps.memory.append_message(assistant_msg)
        # Persist to DB so chat history survives reloads (best-effort).
        with contextlib.suppress(Exception):
            await deps.service.append_message(
                deps.user_id,
                {
                    "conversationId": deps.conversation_id,
                    "role": "assistant",
                    "content": parsed.content,
                    "toolCalls": [c.id for c in parsed.tool_calls],
                },
            )

    return {
        "turns": state.get("turns", 0) + 1,
        "streamed_text": streamed,
        "assistant_text": assistant_text,
        "last_tool_calls": list(parsed.tool_calls),
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "model": model,
    }


def _should_continue(deps: GraphDeps, state: AgentState) -> str:
    """Conditional edge after ``call_model``.

    No tool calls → emit ``done`` (with the buffered streamed text) → finalize.
    Has tool calls → ``execute_tools``. The max-turns check lives on the edge
    after ``execute_tools`` (not here) so the final turn's tools still execute,
    matching the TS ``while (turns < maxTurns)`` semantics.
    """
    last_calls = state.get("last_tool_calls", [])
    if not last_calls:
        # No tool calls → final answer. Emit done with the streamed buffer.
        deps.emitter.emit_done(state.get("streamed_text", ""))
        return "finalize"
    return "execute_tools"


async def _execute_tools_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Per-call: parse → check duplicate → validate → execute (with tool events).

    Mirrors the TS tool-execution loop. After the loop, always emit ``resumed``
    (the TS ``streaming.resume()``), then emit ``done`` and break on all-failed
    or all-duplicate. The max-turns break (no ``done``) is handled by the
    ``_after_tools`` conditional edge.
    """
    parsed_calls: list[ParsedToolCall] = state.get("last_tool_calls", [])
    seen: set[str] = set(state.get("seen_keys", []))
    tool_calls: list[dict[str, Any]] = list(state.get("tool_calls", []))
    execution_results: list[dict[str, Any]] = list(state.get("execution_results", []))

    ctx = _tool_context(deps)
    recent_calls: set[str] = set()
    turn_had_failure = False
    all_duplicates = True

    for call in parsed_calls:
        if call.parse_error:
            # Feed parse error back to the model rather than executing.
            tool_msg = _tool_result_message(
                deps.conversation_id, call, f"Invalid JSON: {call.parse_error}"
            )
            deps.memory.append_message(tool_msg)
            await _persist_tool_result(deps, tool_msg)
            turn_had_failure = True
            all_duplicates = False
            continue

        call_key = f"{call.name}:{call.raw_arguments}"
        if call_key in seen:
            # Skip duplicate tool call — tell the model it was already done.
            tool_msg = _tool_result_message(
                deps.conversation_id,
                call,
                f"Already executed: {call.name}. Do not repeat the same tool call.",
            )
            deps.memory.append_message(tool_msg)
            await _persist_tool_result(deps, tool_msg)
            continue

        seen.add(call_key)
        all_duplicates = False

        result = await deps.executor.execute(call.name, call.arguments, ctx, recent_calls)
        recent_calls.add(call_key)
        execution_results.append(_result_to_dict(result))
        recorded = _to_tool_call_record(call, result, deps.correlation_id)
        tool_calls.append(recorded)
        deps.memory.record_tool_call(_record_to_domain(recorded))
        # Persist the tool call to the DB so it survives reloads (best-effort).
        with contextlib.suppress(Exception):
            await deps.service.record_tool_call(deps.user_id, recorded)

        if isinstance(result, ExecutionFailure):
            action = deps.recovery.classify(
                cast("RecoveryExecutionResult", _result_to_typed_dict(result)), call
            )
            if action["kind"] == "retry_with_feedback":
                tool_msg = _tool_result_message(deps.conversation_id, call, action["feedback"])
            else:
                tool_msg = _tool_result_message(deps.conversation_id, call, result.error)
            deps.memory.append_message(tool_msg)
            await _persist_tool_result(deps, tool_msg)
            turn_had_failure = True
        else:
            tool_msg = _tool_result_message(
                deps.conversation_id, call, json.dumps(_safe_result(result))
            )
            deps.memory.append_message(tool_msg)
            await _persist_tool_result(deps, tool_msg)

    # Always resume after the tool loop (mirrors TS ``streaming.resume()``).
    deps.emitter.emit_resumed()

    turn_results = execution_results[-len(parsed_calls) :] if parsed_calls else []
    all_failed = bool(turn_results) and all(not r.get("ok", False) for r in turn_results)

    if turn_had_failure and all_failed:
        deps.emitter.emit_done(state.get("streamed_text", ""))
        return {
            "seen_keys": list(seen),
            "tool_calls": tool_calls,
            "execution_results": execution_results,
            "break_reason": "done",
        }
    if all_duplicates:
        deps.emitter.emit_done(state.get("streamed_text", ""))
        return {
            "seen_keys": list(seen),
            "tool_calls": tool_calls,
            "execution_results": execution_results,
            "break_reason": "done",
        }

    return {
        "seen_keys": list(seen),
        "tool_calls": tool_calls,
        "execution_results": execution_results,
        "break_reason": "",
    }


def _after_tools(deps: GraphDeps, state: AgentState) -> str:
    """Conditional edge after ``execute_tools``.

    If the tool loop signalled a break (all-failed / all-duplicate) → finalize.
    Else if ``turns >= max_turns`` → finalize WITHOUT emitting ``done`` (the
    parity quirk). Else → loop back to ``call_model``.
    """
    if state.get("break_reason", "") == "done":
        return "finalize"
    if state.get("turns", 0) >= deps.max_turns:
        # maxTurns exhaustion: NO `done` event (parity quirk).
        return "finalize"
    return "call_model"


async def _finalize_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Format the final text, persist the final message, emit the result event."""
    assistant_text = state.get("assistant_text", "")
    results = state.get("execution_results", [])
    final_text = deps.formatter.format(assistant_text, results)

    final_message = Message(
        id=_new_id("m"),
        conversationId=deps.conversation_id,
        role=MessageRole.assistant,
        content=final_text,
        toolCalls=[],
        createdAt=_now_iso(),
    )
    deps.memory.append_message(final_message)
    with contextlib.suppress(Exception):
        await deps.service.append_message(
            deps.user_id,
            {
                "conversationId": deps.conversation_id,
                "role": "assistant",
                "content": final_text,
                "toolCalls": [],
            },
        )

    prompt_tokens = state.get("prompt_tokens", 0)
    completion_tokens = state.get("completion_tokens", 0)
    total_tokens = prompt_tokens + completion_tokens
    cost = _estimate_cost_usd(prompt_tokens, completion_tokens)

    deps.emitter.emit_result(
        {
            "assistantText": final_text,
            "toolCalls": state.get("tool_calls", []),
            "executionResults": results,
            "correlationId": deps.correlation_id,
            "turns": state.get("turns", 0),
            "model": state.get("model", _llm_model(deps.llm)),
            "promptTokenCount": prompt_tokens or None,
            "completionTokenCount": completion_tokens or None,
            "totalTokenCount": total_tokens or None,
            "estimatedCostUsd": cost or None,
        }
    )

    return {
        "assistant_text": final_text,
        "break_reason": "finalized",
    }


async def _generate_suggestions_node(deps: GraphDeps, state: AgentState) -> dict[str, Any]:
    """Generate follow-up suggestion chips and emit a `suggestions` SSE event.

    Runs after ``_finalize_node``. Calls the LLM with a tight JSON prompt to
    produce 2-4 short follow-up suggestions. Best-effort: on any failure
    (malformed JSON, exception, empty items) no event is emitted and the
    frontend falls back to its static chips. Never raises.
    """
    final_text = state.get("assistant_text", "")
    if not final_text:
        return {}
    try:
        snapshot = deps.memory.snapshot(build_system_prompt(deps.tool_specs))
        history = list(snapshot.messages)
        result = await generate_suggestions(deps.llm, history, final_text)
        if result is not None:
            deps.emitter.emit_suggestions(
                cast(Literal["single", "multi"], result["mode"]),
                list(result["items"]),
            )
    except Exception:
        # Best-effort: never break the stream over suggestions.
        pass
    return {}


# ---------------------------------------------------------------------------
# Helpers.
# ---------------------------------------------------------------------------


def _llm_model(llm: BaseChatModel) -> str:
    """Best-effort model identifier for telemetry."""
    return str(getattr(llm, "model", None) or getattr(llm, "model_name", None) or "unknown")


def _tool_context(deps: GraphDeps) -> Any:
    """Build the per-run ``ToolContext`` with progress events forwarded to SSE."""
    from agent.tools.base import ToolContext

    def _on_progress(event: dict[str, Any]) -> None:
        deps.emitter.emit_tool(
            str(event.get("toolName", "")),
            cast(ToolStatus, str(event.get("stage", ""))),
            event.get("message"),
        )

    return ToolContext(
        user_id=deps.user_id,
        service=deps.service,
        correlation_id=deps.correlation_id,
        on_progress=_on_progress,
    )


def _tool_result_message(conversation_id: str, call: ParsedToolCall, content: str) -> Message:
    """Build a tool-role message feeding a tool result back to the model."""
    return Message(
        id=_new_id("m"),
        conversationId=conversation_id,
        role=MessageRole.tool,
        content=content,
        toolCalls=[],
        createdAt=_now_iso(),
    )


async def _persist_tool_result(deps: GraphDeps, msg: Message) -> None:
    """Persist a tool-result message to the DB (best-effort).

    Tool-result messages are part of the conversation history and must be
    persisted so they survive reloads and can be fed back to the model on
    the next run via ``list_messages``.
    """
    with contextlib.suppress(Exception):
        await deps.service.append_message(
            deps.user_id,
            {
                "conversationId": msg.conversationId,
                "role": "tool",
                "content": msg.content,
                "toolCalls": [],
            },
        )


def _safe_result(result: ExecutionResult) -> Any:
    if isinstance(result, ExecutionSuccess):
        return result.result
    return None


def _result_to_dict(result: ExecutionResult) -> dict[str, Any]:
    """Convert an ``ExecutionResult`` to the dict shape the formatter expects."""
    if isinstance(result, ExecutionSuccess):
        return {
            "ok": True,
            "toolName": result.tool_name,
            "result": result.result,
        }
    return {
        "ok": False,
        "toolName": result.tool_name,
        "error": result.error,
    }


def _result_to_typed_dict(result: ExecutionResult) -> dict[str, Any]:
    """Convert an ``ExecutionResult`` to the dict shape ``ErrorRecovery`` expects."""
    if isinstance(result, ExecutionSuccess):
        return {
            "ok": True,
            "toolName": result.tool_name,
            "args": result.args,
            "result": result.result,
            "durationMs": result.duration_ms,
            "attempts": result.attempts,
        }
    return {
        "ok": False,
        "toolName": result.tool_name,
        "args": result.args,
        "error": result.error,
        "durationMs": result.duration_ms,
        "attempts": result.attempts,
        "validationErrors": result.validation_errors,
        "requiresConfirmation": result.requires_confirmation,
    }


def _to_tool_call_record(
    call: ParsedToolCall, result: ExecutionResult, correlation_id: str
) -> dict[str, Any]:
    """Build a ToolCall record dict mirroring the TS ``toToolCallRecord``."""
    if isinstance(result, ExecutionSuccess):
        return {
            "id": call.id,
            "toolName": call.name,
            "arguments": call.arguments if isinstance(call.arguments, dict) else {},
            "result": result.result,
            "status": "success",
            "error": None,
            "correlationId": correlation_id,
            "startedAt": _now_iso(),
            "finishedAt": _now_iso(),
            "durationMs": result.duration_ms,
            "retryCount": max(0, result.attempts - 1),
        }
    return {
        "id": call.id,
        "toolName": call.name,
        "arguments": call.arguments if isinstance(call.arguments, dict) else {},
        "result": None,
        "status": "failed",
        "error": result.error,
        "correlationId": correlation_id,
        "startedAt": _now_iso(),
        "finishedAt": _now_iso(),
        "durationMs": result.duration_ms,
        "retryCount": max(0, result.attempts - 1),
    }


def _record_to_domain(record: dict[str, Any]) -> Any:
    """Convert a tool-call record dict to a domain ``ToolCall`` for memory."""
    from agent.schemas.domain import ToolCall, ToolCallStatus

    return ToolCall(
        id=str(record["id"]),
        toolName=str(record["toolName"]),
        arguments=record["arguments"] if isinstance(record["arguments"], dict) else {},
        result=record.get("result"),
        status=ToolCallStatus(record["status"]),
        error=record.get("error"),
        correlationId=str(record["correlationId"]),
        startedAt=str(record["startedAt"]),
        finishedAt=record.get("finishedAt"),
        durationMs=record.get("durationMs"),
        retryCount=int(record.get("retryCount", 0)),
    )


# ---------------------------------------------------------------------------
# Graph construction + run.
# ---------------------------------------------------------------------------


def build_graph(
    deps: GraphDeps, checkpointer: BaseCheckpointSaver[Any] | None = None
) -> CompiledStateGraph[AgentState]:
    """Build and compile the agentic-loop StateGraph with wired node closures.

    The node functions close over ``deps`` so the graph is fully wired for a
    single dispatch. ``checkpointer`` enables cross-run durability (Postgres in
    production, ``MemorySaver`` by default in tests/dev).
    """
    graph: StateGraph[AgentState] = StateGraph(AgentState)

    async def init_node(state: AgentState) -> dict[str, Any]:
        return await _init_node(deps, state)

    async def think_node(state: AgentState) -> dict[str, Any]:
        return await _think_node(deps, state)

    async def call_model_node(state: AgentState) -> dict[str, Any]:
        return await _call_model_node(deps, state)

    async def execute_tools_node(state: AgentState) -> dict[str, Any]:
        return await _execute_tools_node(deps, state)

    async def finalize_node(state: AgentState) -> dict[str, Any]:
        return await _finalize_node(deps, state)

    async def generate_suggestions_node(state: AgentState) -> dict[str, Any]:
        return await _generate_suggestions_node(deps, state)

    def should_continue(state: AgentState) -> str:
        return _should_continue(deps, state)

    def after_tools(state: AgentState) -> str:
        return _after_tools(deps, state)

    graph.add_node("init", init_node)
    graph.add_node("think", think_node)
    graph.add_node("call_model", call_model_node)
    graph.add_node("execute_tools", execute_tools_node)
    graph.add_node("finalize", finalize_node)
    graph.add_node("generate_suggestions", generate_suggestions_node)

    graph.add_edge(START, "init")
    graph.add_edge("init", "think")
    graph.add_edge("think", "call_model")
    graph.add_conditional_edges(
        "call_model",
        should_continue,
        {"finalize": "finalize", "execute_tools": "execute_tools"},
    )
    graph.add_conditional_edges(
        "execute_tools",
        after_tools,
        {"finalize": "finalize", "call_model": "call_model"},
    )
    graph.add_edge("finalize", "generate_suggestions")
    graph.add_edge("generate_suggestions", END)

    return graph.compile(checkpointer=checkpointer)


async def run_graph(
    llm: BaseChatModel,
    user_id: str,
    conversation_id: str,
    user_text: str,
    service: TaskService,
    emitter: SSEEventEmitter,
    max_turns: int = DEFAULT_MAX_TURNS,
    checkpointer: BaseCheckpointSaver[Any] | None = None,
    thread_id: str | None = None,
) -> DispatchResult:
    """Run a full agent dispatch and return the final result.

    Constructs all harness modules (memory, context, validator, executor,
    recovery, formatter), wires them into a ``GraphDeps``, builds the graph,
    and drives it to completion via ``astream``. SSE events are emitted inside
    the node closures as the graph executes.
    """
    # The summariser is only invoked when compaction triggers; for the
    # foundation/dev path a no-op summariser is sufficient (compaction is
    # budget-gated and rarely fires in tests). A real summariser is wired in
    # production via dependency injection.
    memory = MemoryManager(_LocalNoopSummariser())

    context = ContextBuilder()
    tool_specs = list(ALL_TOOL_SPECS)
    registry = cast("dict[str, ValidatorToolSpec]", {s.name: s for s in tool_specs})
    validator = Validator(registry, DefaultPermissionManager(default_policy))
    executor = Executor(validator, RetryManager())
    recovery = ErrorRecovery()
    formatter = ResponseFormatter()

    correlation_id = f"corr_{int(time.time() * 1000)}_{_short_rand()}"
    cp = checkpointer if checkpointer is not None else MemorySaver()
    tid = thread_id if thread_id is not None else conversation_id

    deps = GraphDeps(
        llm=llm,
        tool_specs=tool_specs,
        memory=memory,
        context=context,
        executor=executor,
        recovery=recovery,
        formatter=formatter,
        service=service,
        emitter=emitter,
        user_id=user_id,
        conversation_id=conversation_id,
        correlation_id=correlation_id,
        max_turns=max_turns,
    )

    # Bind the tool catalogue to the LLM so real models can emit structured
    # ``tool_calls``. MockLLM emits tool_calls directly via intent matching and
    # has no meaningful ``bind_tools`` override, so we skip binding for it to
    # keep the mock path identical to the pre-change behaviour.
    is_mock = "mock" in getattr(llm, "_llm_type", "") or not hasattr(llm, "bind_tools")
    if not is_mock:
        ctx = _tool_context(deps)
        tools = build_tools(ctx)
        deps.bound_llm = cast("BaseChatModel", llm.bind_tools(tools))

    compiled = build_graph(deps, checkpointer=cp)

    initial_state: AgentState = {"user_text": user_text}
    config = cast(RunnableConfig, {"configurable": {"thread_id": tid}})

    final_state: dict[str, Any] = dict(initial_state)
    async for chunk in compiled.astream(initial_state, config=config):
        for update in chunk.values():
            if isinstance(update, dict):
                final_state.update(update)

    prompt_tokens = int(final_state.get("prompt_tokens", 0) or 0)
    completion_tokens = int(final_state.get("completion_tokens", 0) or 0)
    total_tokens = prompt_tokens + completion_tokens
    cost = _estimate_cost_usd(prompt_tokens, completion_tokens)

    return DispatchResult(
        assistant_text=str(final_state.get("assistant_text", "")),
        tool_calls=list(final_state.get("tool_calls", [])),
        execution_results=list(final_state.get("execution_results", [])),
        correlation_id=correlation_id,
        turns=int(final_state.get("turns", 0)),
        model=str(final_state.get("model", _llm_model(llm))),
        prompt_token_count=prompt_tokens,
        completion_token_count=completion_tokens,
        total_token_count=total_tokens,
        estimated_cost_usd=cost,
    )


# ---------------------------------------------------------------------------
# Local no-op summariser fallback (avoids importing a private name).
# ---------------------------------------------------------------------------


class _LocalNoopSummariser:
    """Default summariser mirroring the TS ``Agent`` default.

    Preserves prior conversation content (role + truncated content per
    message) rather than eliding it, so the model retains AI/user history
    after compaction. The TS ``Agent`` constructor uses the same shape; this
    keeps the Python agent's long-context behaviour at parity.
    """

    async def summarise(self, messages: list[Message]) -> str:
        lines = [f"{m.role}: {m.content[:200]}" for m in messages]
        return f"Summary of {len(messages)} earlier messages:\n" + "\n".join(lines)
