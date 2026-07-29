"""Parity tests — assert the Python agent's SSE event sequences match the
golden sequences captured from the TypeScript harness (Task 13).

This is the CORE PARITY GATE between the Python LangGraph agent and the TS
Dispatcher. For each golden file under ``golden/``, we replay the same input
through ``run_graph`` with the appropriate MockLLM variant + StubTaskService
seed state and assert:

1. The event **type** sequence matches exactly (the primary gate — ids,
   timestamps, token counts and other non-deterministic fields are NOT
   compared byte-for-byte).
2. The terminal ``result`` event's ``turns`` matches (fully deterministic).
3. The terminal ``result`` event's ``assistantText`` matches after
   normalising the per-tool error detail (Zod and Pydantic emit different
   min-length / not-found wording; only the structure is compared).

Four golden cases require MockLLM variants that force a specific behaviour the
default intent-matching mock cannot express (all-failed break, duplicate call,
max-turns break, validation error). These variants live in this module and
mirror the TS mock variants used to capture the golden files.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field
from typing_extensions import override

from agent.graph import run_graph
from agent.llm import MockLLM
from agent.sse_emitter import SSEEventEmitter
from agent.stub_task_service import StubTaskService

GOLDEN = Path(__file__).parent / "golden"


# ---------------------------------------------------------------------------
# Variant MockLLMs for the edge-case golden files.
# ---------------------------------------------------------------------------


class _ScriptedMockBase(BaseChatModel):
    """Base for variant mocks that always emit canned tool calls.

    Unlike ``MockLLM`` (which emits a final prose response once a
    ``ToolMessage`` is present), these variants keep emitting tool calls every
    turn so the agentic loop hits the desired break condition (all-failed,
    all-duplicate, max-turns, validation-error). Each subclass overrides
    ``_calls_for_turn`` to supply the canned calls for a given 1-based turn.
    """

    model: str = Field(default="mock/scripted")
    _turn: int = 0

    @property
    def _llm_type(self) -> str:
        return "mock-scripted"

    def _calls_for_turn(self, turn: int) -> list[dict[str, Any]]:
        raise NotImplementedError

    @staticmethod
    def _last_user_text(messages: list[BaseMessage]) -> str:
        for m in reversed(messages):
            if isinstance(m, HumanMessage):
                content = m.content
                if isinstance(content, str):
                    return content.lower()
                return " ".join(
                    str(b.get("text", "")) for b in content if isinstance(b, dict)
                ).lower()
        return ""

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        self._turn += 1
        calls = self._calls_for_turn(self._turn)
        text = self._last_user_text(messages)
        prompt_tokens = math.ceil(len(text) / 4)
        msg = AIMessage(
            content="",
            tool_calls=calls,
            response_metadata={
                "model": self.model,
                "finish_reason": "tool_calls",
                "usage": {
                    "prompt_tokens": prompt_tokens,
                    "completion_tokens": 8,
                    "total_tokens": prompt_tokens + 8,
                },
            },
        )
        gen = ChatGeneration(message=msg, generation_info=msg.response_metadata)
        return ChatResult(generations=[gen])

    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(cast(list[BaseMessage], input))
            return cast(AIMessage, result.generations[0].message)
        return cast(AIMessage, super().invoke(input, config=config, **kwargs))


class AllFailedMockLLM(_ScriptedMockBase):
    """Emit ``complete_task({ id: "nonexistent" })`` — the task doesn't exist so
    execution fails, triggering the all-failed break (``done`` + finalize)."""

    model: str = Field(default="mock/all-failed")

    def _calls_for_turn(self, turn: int) -> list[dict[str, Any]]:
        return [{"id": "call_1_0", "name": "complete_task", "args": {"id": "nonexistent"}}]


class DuplicateMockLLM(_ScriptedMockBase):
    """Emit the same ``get_tasks({ status: "active" })`` every turn. The second
    turn's call is a cross-turn duplicate → all-duplicate break."""

    model: str = Field(default="mock/duplicate")

    def _calls_for_turn(self, turn: int) -> list[dict[str, Any]]:
        return [{"id": "call_1_0", "name": "get_tasks", "args": {"status": "active"}}]


class MaxTurnsMockLLM(_ScriptedMockBase):
    """Emit ``search_tasks`` with a unique query each turn so duplicate
    detection never trips and the loop runs until ``max_turns`` (no ``done``
    event — the parity quirk)."""

    model: str = Field(default="mock/max-turns")

    def _calls_for_turn(self, turn: int) -> list[dict[str, Any]]:
        return [{"id": f"call_{turn}_0", "name": "search_tasks", "args": {"query": f"turn{turn}"}}]


class ValidationErrorMockLLM(_ScriptedMockBase):
    """Emit ``create_task({ title: "" })`` — Pydantic min_length validation
    fails before any tool progress event, triggering the all-failed break."""

    model: str = Field(default="mock/validation-error")

    def _calls_for_turn(self, turn: int) -> list[dict[str, Any]]:
        return [{"id": "call_1_0", "name": "create_task", "args": {"title": ""}}]


# ---------------------------------------------------------------------------
# Per-case configuration: which LLM, max_turns, and seed state to use.
# ---------------------------------------------------------------------------

_SeedFn = Callable[[StubTaskService, str], Awaitable[None]]

_VARIANT_LLMS: dict[str, type[BaseChatModel]] = {
    "all_failed_break": AllFailedMockLLM,
    "duplicate_call": DuplicateMockLLM,
    "max_turns_break": MaxTurnsMockLLM,
    "validation_error": ValidationErrorMockLLM,
}

_MAX_TURNS: dict[str, int] = {"max_turns_break": 2}


async def _seed_multi_turn(svc: StubTaskService, user_id: str) -> None:
    """Pre-create one completed task named "B" (mirrors the TS seed state)."""
    task = await svc.create_task(user_id, {"title": "B"})
    await svc.complete_task(user_id, task.id)


async def _seed_summarize_week(svc: StubTaskService, user_id: str) -> None:
    """Pre-create one active task with no due date.

    The task is active (so ``analytics.totalActive == 1``) but has no due date,
    so it falls outside the ``this_week`` due-date range query and the
    summariser reports ``total: 0, active: 0`` — matching the golden shape.
    """
    await svc.create_task(user_id, {"title": "Seed active task"})


_SEEDS: dict[str, _SeedFn] = {
    "multi_turn_get_then_bulk_delete": _seed_multi_turn,
    "summarize_week": _seed_summarize_week,
}


@dataclass(frozen=True)
class _CaseConfig:
    llm: BaseChatModel
    max_turns: int
    seed: _SeedFn | None


def _config_for(stem: str) -> _CaseConfig:
    llm_cls = _VARIANT_LLMS.get(stem, MockLLM)
    return _CaseConfig(
        llm=llm_cls(),
        max_turns=_MAX_TURNS.get(stem, 10),
        seed=_SEEDS.get(stem),
    )


# ---------------------------------------------------------------------------
# Event parsing + normalisation helpers.
# ---------------------------------------------------------------------------


def _parse_frame(frame: str) -> dict[str, Any]:
    body = frame.removeprefix("data: ").strip()
    obj = json.loads(body)
    return cast(dict[str, Any], obj)


def _event_type(frame: str) -> str:
    return str(_parse_frame(frame)["type"])


def _result_event(frames: list[str]) -> dict[str, Any]:
    for frame in frames:
        obj = _parse_frame(frame)
        if obj.get("type") == "result":
            return obj
    raise AssertionError("no result event in sequence")


def _normalize_assistant_text(text: str) -> str:
    """Normalise the per-tool error detail in failure-formatted assistant text.

    The formatter emits ``"I ran into N problem(s):\\n- <tool>: <detail>"`` on
    all-failed / validation-error breaks. The ``<detail>`` wording differs
    between the TS harness (Zod messages, e.g. "String must contain at least 1
    character(s)") and the Python agent (Pydantic messages, e.g. "String
    should have at least 1 character"). Collapse the detail to a placeholder
    so only the structure (count + tool name) is compared. Non-error prose
    ("Done. Let me know...", out-of-scope message) is unaffected.
    """
    return re.sub(r"^(- \w+: ).*$", r"\1<error>", text, flags=re.MULTILINE)


# ---------------------------------------------------------------------------
# The parity test.
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("golden_file", sorted(GOLDEN.glob("*.json")))
async def test_parity(golden_file: Path) -> None:
    data = json.loads(golden_file.read_text(encoding="utf-8"))  # noqa: ASYNC240
    cfg = _config_for(golden_file.stem)

    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "T")
    if cfg.seed is not None:
        await cfg.seed(svc, "u1")

    events: list[str] = []
    em = SSEEventEmitter(events.append)
    await run_graph(
        cfg.llm,
        "u1",
        conv.id,
        str(data["input"]),
        svc,
        em,
        max_turns=cfg.max_turns,
    )

    # 1. Event TYPE sequence must match exactly (the core parity gate).
    # Filter out ``thinking`` events — they are a Python-only chain-of-thought
    # addition not present in the TS golden captures, and do not affect the
    # agentic loop's behavioural parity.
    py_types = [t for e in events if (t := _event_type(e)) != "thinking"]
    golden_types = [_event_type(e) for e in data["events"]]
    assert py_types == golden_types, (
        f"{golden_file.name}: event type sequence mismatch\n"
        f"  python: {py_types}\n  golden: {golden_types}"
    )

    # 2. The terminal `result` event's deterministic key fields must match.
    py_result = _result_event(events)
    golden_result = _result_event(data["events"])
    assert py_result["turns"] == golden_result["turns"], (
        f"{golden_file.name}: turns mismatch {py_result['turns']} != {golden_result['turns']}"
    )
    assert _normalize_assistant_text(str(py_result["assistantText"])) == _normalize_assistant_text(
        str(golden_result["assistantText"])
    ), (
        f"{golden_file.name}: assistantText mismatch\n"
        f"  python: {py_result['assistantText']!r}\n"
        f"  golden: {golden_result['assistantText']!r}"
    )
