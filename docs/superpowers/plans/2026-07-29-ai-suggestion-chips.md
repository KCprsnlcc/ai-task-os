# AI-Generated Follow-up Suggestion Chips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After every AI response, the agent makes one extra LLM call to generate 2-4 follow-up suggestion chips that appear above the chat input, in `single` (click = send) or `multi` (toggle + Enter) mode.

**Architecture:** New `agent/suggestions.py` module calls the LLM with a tight JSON prompt. A new `_generate_suggestions_node` runs after `_finalize_node` in the LangGraph topology, emitting a `suggestions` SSE event. The web `agent-store` holds ephemeral suggestion state; `Composer.tsx` renders single/multi chips, falling back to the existing static `SUGGESTIONS` when no AI suggestions are present.

**Tech Stack:** Python (LangGraph, Pydantic, langchain-core), TypeScript (Zustand, React, shared Zod types), Vitest (web), pytest (agent).

## Global Constraints

- Strict TypeScript, `noImplicitAny`, `noUncheckedIndexedAccess` — agent-store additions must be fully typed.
- Python: ruff + mypy --strict. New module needs leading architecture comment.
- SSE wire format: `data: <json>\n\n` with `exclude_none=True`. New event must follow this.
- `StreamingEvent` union lives in `packages/shared/src/ai/streaming/streaming-manager.ts` — both Python `schemas/events.py` and TS union must stay in sync.
- Suggestions are ephemeral — never persisted to DB. `reset`/`loadMessages`/`finalizeAssistant` clear them.
- Suggestion generation is best-effort — any failure means no `suggestions` event, falling back to static chips. No user-facing error.
- Each suggestion item ≤ 60 chars, no quotes/numbering/trailing punctuation.
- `generate_suggestions` returns `{"mode": "single"|"multi", "items": list[str]}` or `None`.

---

## File Structure

**New files:**
- `apps/agent/agent/suggestions.py` — `generate_suggestions(llm, history, final_text) -> dict | None`. Single responsibility: produce follow-up suggestions from the LLM.
- `apps/agent/tests/test_suggestions.py` — unit tests for `generate_suggestions` (valid JSON, malformed JSON, missing fields, empty items, exception path).
- `apps/web/src/store/agent-store.test.ts` — unit tests for `agent-store` suggestions handling (new — the web app has no store tests yet, this establishes the pattern).

**Modified files:**
- `apps/agent/agent/schemas/events.py` — add `SuggestionsEvent` model.
- `apps/agent/agent/sse_emitter.py` — add `emit_suggestions` method.
- `apps/agent/agent/graph.py` — add `_generate_suggestions_node`, wire `finalize → generate_suggestions → END`.
- `apps/agent/tests/test_sse_emitter.py` — add tests for `emit_suggestions`.
- `apps/agent/tests/test_graph.py` — add test that `suggestions` event is emitted after `result`.
- `packages/shared/src/ai/streaming/streaming-manager.ts` — add `suggestions` variant to `StreamingEvent` union.
- `apps/web/src/store/agent-store.ts` — add `suggestions`, `selectedSuggestions` state + `setSuggestions`, `toggleSuggestion`, `clearSuggestions` actions; handle `suggestions` in `applyEvent`; clear in `reset`/`loadMessages`/`finalizeAssistant`.
- `apps/web/src/features/chat/Composer.tsx` — render AI suggestions (single/multi), fall back to static `SUGGESTIONS`.

---

### Task 1: SuggestionsEvent schema + emit_suggestions

**Files:**
- Modify: `apps/agent/agent/schemas/events.py` (append new model)
- Modify: `apps/agent/agent/sse_emitter.py` (add `emit_suggestions`)
- Test: `apps/agent/tests/test_sse_emitter.py` (add tests)

**Interfaces:**
- Produces: `SuggestionsEvent(type="suggestions", mode: "single"|"multi", items: list[str])` and `SSEEventEmitter.emit_suggestions(mode: str, items: list[str]) -> None`.

- [ ] **Step 1: Write the failing tests**

Append to `apps/agent/tests/test_sse_emitter.py`:

```python
from agent.schemas.events import SuggestionsEvent


def test_suggestions_event_single_mode_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_suggestions("single", ["high", "medium", "low"])
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {
        "type": "suggestions",
        "mode": "single",
        "items": ["high", "medium", "low"],
    }


def test_suggestions_event_multi_mode_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_suggestions("multi", ["add due date", "set priority"])
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["type"] == "suggestions"
    assert body["mode"] == "multi"
    assert body["items"] == ["add due date", "set priority"]


def test_suggestions_event_model_defaults() -> None:
    e = SuggestionsEvent(mode="single", items=["a"])
    assert e.type == "suggestions"
    assert e.mode == "single"
    assert e.items == ["a"]
```

Also add `SuggestionsEvent` to the existing import block at the top of the file.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/agent && uv run pytest tests/test_sse_emitter.py -v`
Expected: FAIL — `ImportError: cannot import name 'SuggestionsEvent'` and `AttributeError: 'SSEEventEmitter' object has no attribute 'emit_suggestions'`.

- [ ] **Step 3: Add the SuggestionsEvent model**

Append to `apps/agent/agent/schemas/events.py` (after `ResultEvent`):

```python
class SuggestionsEvent(BaseModel):
    """Follow-up suggestion chips emitted after the final assistant response.

    Carries 2-4 short suggested next-user-messages plus a mode that tells the
    frontend how to render them: ``single`` (click = send immediately) for
    distinct-choice questions, ``multi`` (toggle + Enter) for combinable
    answers. Ephemeral — never persisted; the frontend falls back to static
    chips when absent.
    """

    type: Literal["suggestions"] = "suggestions"
    mode: Literal["single", "multi"]
    items: list[str]
```

- [ ] **Step 4: Add emit_suggestions to SSEEventEmitter**

In `apps/agent/agent/sse_emitter.py`:

1. Add `SuggestionsEvent` to the import block from `agent.schemas.events`:

```python
from agent.schemas.events import (
    DoneEvent,
    ErrorEvent,
    PausedEvent,
    ResultEvent,
    ResumedEvent,
    SuggestionsEvent,
    TextEvent,
    ThinkingEvent,
    ToolEvent,
)
```

2. Add the method (after `emit_result`, before `frame`):

```python
    def emit_suggestions(self, mode: str, items: list[str]) -> None:
        """Emit follow-up suggestion chips after the final assistant response.

        ``mode`` is ``"single"`` (click = send) or ``"multi"`` (toggle + Enter).
        Best-effort: callers should suppress exceptions so a failure here does
        not break the stream — the frontend simply falls back to static chips.
        """
        self._emit(SuggestionsEvent(mode=mode, items=items))
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_sse_emitter.py -v`
Expected: PASS — all tests including the 3 new ones.

- [ ] **Step 6: Lint + typecheck**

Run: `cd apps/agent && uv run ruff check agent/schemas/events.py agent/sse_emitter.py tests/test_sse_emitter.py && uv run mypy agent/schemas/events.py agent/sse_emitter.py`
Expected: No errors.

- [ ] **Step 7: Commit**

```bash
git add apps/agent/agent/schemas/events.py apps/agent/agent/sse_emitter.py apps/agent/tests/test_sse_emitter.py
git commit -m "feat(agent): add SuggestionsEvent + emit_suggestions for follow-up chips"
```

---

### Task 2: generate_suggestions module

**Files:**
- Create: `apps/agent/agent/suggestions.py`
- Test: `apps/agent/tests/test_suggestions.py`

**Interfaces:**
- Consumes: `BaseChatModel` from langchain-core, `list[BaseMessage]` conversation history, `str` final assistant text.
- Produces: `async def generate_suggestions(llm: BaseChatModel, history: list[BaseMessage], final_text: str) -> dict[str, Any] | None` returning `{"mode": "single"|"multi", "items": list[str]}` or `None` on any failure.

- [ ] **Step 1: Write the failing tests**

Create `apps/agent/tests/test_suggestions.py`:

```python
"""Tests for generate_suggestions — the follow-up chip generator.

Verifies valid JSON parsing, malformed-JSON handling, missing-field handling,
empty-items handling, and the exception path (returns None on any failure so
the stream never breaks).
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field
from typing_extensions import override

from agent.suggestions import generate_suggestions


class _ScriptedLLM(BaseChatModel):
    """Mock chat model that returns a canned string content for any invoke."""

    model: str = Field(default="mock/scripted")
    _canned: str = ""

    def set_response(self, text: str) -> None:
        self._canned = text

    @property
    def _llm_type(self) -> str:
        return "mock-scripted"

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        msg = AIMessage(content=self._canned)
        gen = ChatGeneration(message=msg)
        return ChatResult(generations=[gen])

    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(list(input))
            return result.generations[0].message  # type: ignore[no-any-return]
        return super().invoke(input, config=config, **kwargs)  # type: ignore[no-any-return]


@pytest.mark.asyncio
async def test_generate_suggestions_parses_valid_single_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": ["high", "medium", "low"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "What priority?")
    assert result == {"mode": "single", "items": ["high", "medium", "low"]}


@pytest.mark.asyncio
async def test_generate_suggestions_parses_valid_multi_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "multi", "items": ["add due date", "set priority"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result == {"mode": "multi", "items": ["add due date", "set priority"]}


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_malformed_json() -> None:
    llm = _ScriptedLLM()
    llm.set_response("not json at all")
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_missing_fields() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single"}))  # no items
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_empty_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": []}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_invalid_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "other", "items": ["a"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_exception() -> None:
    class _BoomLLM(BaseChatModel):
        model: str = Field(default="mock/boom")

        @property
        def _llm_type(self) -> str:
            return "mock-boom"

        @override
        def _generate(self, *args: Any, **kwargs: Any) -> ChatResult:
            raise RuntimeError("boom")

        def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
            raise RuntimeError("boom")

    result = await generate_suggestions(_BoomLLM(), [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_strips_trailing_punctuation_from_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": ["high.", "medium?", "low!"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "What priority?")
    assert result is not None
    assert result["items"] == ["high", "medium", "low"]


@pytest.mark.asyncio
async def test_generate_suggestions_truncates_to_four_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(
        json.dumps({"mode": "single", "items": ["a", "b", "c", "d", "e", "f"]})
    )
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is not None
    assert len(result["items"]) == 4
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/agent && uv run pytest tests/test_suggestions.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'agent.suggestions'`.

- [ ] **Step 3: Create the suggestions module**

Create `apps/agent/agent/suggestions.py`:

```python
"""Follow-up suggestion chip generator.

Architecture
------------
Single concern: after the agent finalizes its response, call the LLM with a
tight JSON-only prompt to produce 2-4 short follow-up suggestions the user
might say next. Returns ``{"mode": "single"|"multi", "items": list[str]}``
or ``None`` on any failure (malformed JSON, missing fields, exception).

This module never raises — the caller (the graph node) treats ``None`` as
"no suggestions, fall back to static chips". This keeps the stream resilient:
a suggestion-generation failure must never break the agent run.

The prompt instructs the model to use ``single`` mode for distinct-choice
questions (items are the choices) and ``multi`` for combinable answers. Items
are stripped of trailing punctuation and truncated to 4 entries to keep the
chip row tidy.
"""

from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage

_VALID_MODES = {"single", "multi"}
_MAX_ITEMS = 4
_MAX_ITEM_LEN = 60

_PROMPT = (
    "You are a suggestion generator for a task-management assistant. Given the "
    "conversation and the assistant's last response, generate 2-4 short "
    "follow-up messages the user might say next. Output JSON ONLY, no prose:\n"
    '{"mode": "single"|"multi", "items": ["...", "..."]}\n\n'
    "- Use \"single\" when the last response is a question with distinct "
    'choices (make the items the choices, e.g. "high", "medium", "low").\n'
    "- Use \"multi\" when the user might want to combine multiple answers or "
    "add their own context.\n"
    "- Keep each item under 60 characters. No quotes, no numbering, no "
    "trailing punctuation.\n"
)


def _clean_item(text: str) -> str:
    """Strip surrounding whitespace and trailing punctuation from an item."""
    cleaned = text.strip().strip('"').strip()
    # Strip trailing punctuation: . ? ! , ; :
    cleaned = re.sub(r"[.?!,;:]+$", "", cleaned).strip()
    if len(cleaned) > _MAX_ITEM_LEN:
        cleaned = cleaned[:_MAX_ITEM_LEN].rstrip()
    return cleaned


def _parse_response(raw: str) -> dict[str, Any] | None:
    """Parse and validate the LLM's JSON response.

    Returns the validated dict or ``None`` if the response is malformed,
    missing required fields, has an invalid mode, or produces no usable items.
    """
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(parsed, dict):
        return None
    mode = parsed.get("mode")
    if mode not in _VALID_MODES:
        return None
    raw_items = parsed.get("items")
    if not isinstance(raw_items, list):
        return None
    items = [_clean_item(str(x)) for x in raw_items if isinstance(x, (str, int, float))]
    items = [it for it in items if it]
    if not items:
        return None
    return {"mode": mode, "items": items[:_MAX_ITEMS]}


async def generate_suggestions(
    llm: BaseChatModel,
    history: list[BaseMessage],
    final_text: str,
) -> dict[str, Any] | None:
    """Call the LLM to produce 2-4 follow-up suggestions.

    Returns ``{"mode": "single"|"multi", "items": list[str]}`` or ``None`` on
    any failure. Never raises.
    """
    try:
        system = SystemMessage(content=_PROMPT)
        # Include the last few turns of history + the final text as context.
        recent = history[-6:]
        context_msg = HumanMessage(
            content=(
                f"Assistant's last response:\n{final_text}\n\n"
                "Generate the follow-up suggestions JSON now."
            )
        )
        response = llm.invoke([system, *recent, context_msg])
        content = response.content if isinstance(response.content, str) else str(response.content)
        return _parse_response(content)
    except Exception:
        return None
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_suggestions.py -v`
Expected: PASS — all 9 tests.

- [ ] **Step 5: Lint + typecheck**

Run: `cd apps/agent && uv run ruff check agent/suggestions.py tests/test_suggestions.py && uv run mypy agent/suggestions.py`
Expected: No errors.

- [ ] **Step 6: Commit**

```bash
git add apps/agent/agent/suggestions.py apps/agent/tests/test_suggestions.py
git commit -m "feat(agent): add generate_suggestions module for follow-up chips"
```

---

### Task 3: Wire _generate_suggestions_node into the graph

**Files:**
- Modify: `apps/agent/agent/graph.py` (add node, change topology `finalize → generate_suggestions → END`)
- Test: `apps/agent/tests/test_graph.py` (add test that `suggestions` event is emitted after `result`)

**Interfaces:**
- Consumes: `generate_suggestions` from `agent.suggestions`, `GraphDeps.llm`, `GraphDeps.memory` (for history), `deps.emitter.emit_suggestions`.
- Produces: graph emits a `suggestions` SSE event after the `result` event, then terminates.

- [ ] **Step 1: Write the failing test**

Append to `apps/agent/tests/test_graph.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/agent && uv run pytest tests/test_graph.py::test_graph_emits_suggestions_after_result tests/test_graph.py::test_graph_no_suggestions_event_when_generation_fails -v`
Expected: FAIL — `assert "suggestions" in types` fails (no suggestions event emitted yet).

- [ ] **Step 3: Add the _generate_suggestions_node**

In `apps/agent/agent/graph.py`:

1. Add the import at the top with the other agent imports:

```python
from agent.suggestions import generate_suggestions
```

2. Add the node function after `_finalize_node` (around line 674, before the `# Helpers` section):

```python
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
            deps.emitter.emit_suggestions(str(result["mode"]), list(result["items"]))
    except Exception:
        # Best-effort: never break the stream over suggestions.
        pass
    return {}
```

- [ ] **Step 4: Wire the node into build_graph**

In `build_graph` in `apps/agent/agent/graph.py`:

1. Add the closure after `finalize_node`:

```python
    async def generate_suggestions_node(state: AgentState) -> dict[str, Any]:
        return await _generate_suggestions_node(deps, state)
```

2. Register the node after `graph.add_node("finalize", finalize_node)`:

```python
    graph.add_node("generate_suggestions", generate_suggestions_node)
```

3. Change the final edge from `graph.add_edge("finalize", END)` to:

```python
    graph.add_edge("finalize", "generate_suggestions")
    graph.add_edge("generate_suggestions", END)
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_graph.py -v`
Expected: PASS — all existing tests + the 2 new ones.

- [ ] **Step 6: Lint + typecheck**

Run: `cd apps/agent && uv run ruff check agent/graph.py tests/test_graph.py && uv run mypy agent/graph.py`
Expected: No errors.

- [ ] **Step 7: Run the full agent test suite to check for regressions**

Run: `cd apps/agent && uv run pytest -x`
Expected: PASS — no regressions.

- [ ] **Step 8: Commit**

```bash
git add apps/agent/agent/graph.py apps/agent/tests/test_graph.py
git commit -m "feat(agent): wire _generate_suggestions_node after finalize"
```

---

### Task 4: Add suggestions variant to the shared StreamingEvent union

**Files:**
- Modify: `packages/shared/src/ai/streaming/streaming-manager.ts`

**Interfaces:**
- Produces: `StreamingEvent` now includes `{ type: 'suggestions'; mode: 'single' | 'multi'; items: string[] }`.

- [ ] **Step 1: Add the variant to the union**

In `packages/shared/src/ai/streaming/streaming-manager.ts`, update the `StreamingEvent` type (after the `error` variant, before the closing semicolon):

```typescript
export type StreamingEvent =
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'paused'; reason: 'tool_calls' }
  | { type: 'tool'; toolName: string; status: 'validated' | 'executing' | 'success' | 'failed'; message?: string }
  | { type: 'resumed' }
  | { type: 'done'; content: string }
  | { type: 'error'; message: string }
  | { type: 'suggestions'; mode: 'single' | 'multi'; items: string[] };
```

- [ ] **Step 2: Typecheck the shared package**

Run: `pnpm --filter @tusk/shared typecheck`
Expected: PASS — no errors.

- [ ] **Step 3: Build the shared package (so the web app picks up the new type)**

Run: `pnpm --filter @tusk/shared build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/ai/streaming/streaming-manager.ts
git commit -m "feat(shared): add suggestions variant to StreamingEvent union"
```

---

### Task 5: agent-store suggestions state + actions + applyEvent

**Files:**
- Modify: `apps/web/src/store/agent-store.ts`
- Create: `apps/web/src/store/agent-store.test.ts`

**Interfaces:**
- Produces: `useAgentStore` exposes `suggestions: { mode: 'single' | 'multi'; items: string[] } | null`, `selectedSuggestions: string[]`, and actions `setSuggestions`, `toggleSuggestion`, `clearSuggestions`. `applyEvent` handles `{ type: 'suggestions', mode, items }`. `reset`, `loadMessages`, `finalizeAssistant` clear suggestions.

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/store/agent-store.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { useAgentStore } from './agent-store';

describe('agent-store suggestions', () => {
  beforeEach(() => {
    useAgentStore.getState().reset();
  });

  it('starts with no suggestions', () => {
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('setSuggestions stores the suggestions and resets selection', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a', 'b'] });
    expect(useAgentStore.getState().suggestions).toEqual({ mode: 'single', items: ['a', 'b'] });
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('setSuggestions(null) clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a'] });
    useAgentStore.getState().setSuggestions(null);
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('toggleSuggestion adds and removes text in multi mode', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a', 'b', 'c'] });
    useAgentStore.getState().toggleSuggestion('a');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['a']);
    useAgentStore.getState().toggleSuggestion('b');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['a', 'b']);
    useAgentStore.getState().toggleSuggestion('a');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['b']);
  });

  it('clearSuggestions resets both fields', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a'] });
    useAgentStore.getState().toggleSuggestion('a');
    useAgentStore.getState().clearSuggestions();
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('applyEvent handles suggestions event', () => {
    useAgentStore.getState().applyEvent({ type: 'suggestions', mode: 'single', items: ['x', 'y'] });
    expect(useAgentStore.getState().suggestions).toEqual({ mode: 'single', items: ['x', 'y'] });
  });

  it('reset clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    useAgentStore.getState().reset();
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('loadMessages clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    useAgentStore.getState().loadMessages([]);
    expect(useAgentStore.getState().suggestions).toBeNull();
  });

  it('finalizeAssistant clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    const id = useAgentStore.getState().beginAssistant();
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['b'] });
    useAgentStore.getState().finalizeAssistant(id, 'final text');
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @tusk/web test`
Expected: FAIL — `suggestions` is `undefined`, `setSuggestions` is not a function, `applyEvent` doesn't handle `suggestions`.

- [ ] **Step 3: Add the state, actions, and applyEvent handling**

In `apps/web/src/store/agent-store.ts`:

1. Add a `Suggestions` type and the new state fields + actions to the `AgentState` interface. After the `abort: AbortController | null;` field:

```typescript
  suggestions: { mode: 'single' | 'multi'; items: string[] } | null;
  selectedSuggestions: string[];
```

And in the actions section (after `setAbort`):

```typescript
  setSuggestions: (s: { mode: 'single' | 'multi'; items: string[] } | null) => void;
  toggleSuggestion: (text: string) => void;
  clearSuggestions: () => void;
```

2. Add initial state (after `abort: null,`):

```typescript
  suggestions: null,
  selectedSuggestions: [],
```

3. Add the action implementations (after `setAbort`):

```typescript
  setSuggestions: (s) =>
    set({ suggestions: s, selectedSuggestions: [] }),

  toggleSuggestion: (text) =>
    set((s) => {
      const sel = s.selectedSuggestions;
      const next = sel.includes(text) ? sel.filter((t) => t !== text) : [...sel, text];
      return { selectedSuggestions: next };
    }),

  clearSuggestions: () => set({ suggestions: null, selectedSuggestions: [] }),
```

4. Update `reset` to clear suggestions:

```typescript
  reset: () => set({ messages: [], status: 'idle', streamingText: '', suggestions: null, selectedSuggestions: [] }),
```

5. Update `loadMessages` to clear suggestions:

```typescript
  loadMessages: (msgs) => set({ messages: msgs, suggestions: null, selectedSuggestions: [] }),
```

6. Update `finalizeAssistant` to clear suggestions:

```typescript
  finalizeAssistant: (id, content) =>
    set((s) => ({
      messages: s.messages.map((m) => (m.id === id ? { ...m, content, streaming: false } : m)),
      status: 'idle',
      streamingText: '',
      suggestions: null,
      selectedSuggestions: [],
    })),
```

7. Add the `suggestions` case to `applyEvent` (after the `done` case):

```typescript
      case 'suggestions':
        state.setSuggestions({ mode: e.mode, items: e.items });
        break;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @tusk/web test`
Expected: PASS — all 9 tests.

- [ ] **Step 5: Typecheck the web app**

Run: `pnpm --filter @tusk/web typecheck`
Expected: PASS — no errors.

- [ ] **Step 6: Lint**

Run: `pnpm --filter @tusk/web lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/store/agent-store.ts apps/web/src/store/agent-store.test.ts
git commit -m "feat(web): add suggestions state + actions to agent-store"
```

---

### Task 6: Composer renders AI suggestion chips (single + multi)

**Files:**
- Modify: `apps/web/src/features/chat/Composer.tsx`

**Interfaces:**
- Consumes: `useAgentStore` `suggestions`, `selectedSuggestions`, `setSuggestions`, `toggleSuggestion`, `clearSuggestions`; `useAgent` `send`; existing `SUGGESTIONS` static fallback.
- Produces: Composer renders AI chips above the textarea when `suggestions` is non-null and input is empty and not busy. `single` = click sends immediately. `multi` = toggle + Enter sends combined text. Falls back to static `SUGGESTIONS` when `suggestions` is null.

- [ ] **Step 1: Read the current Composer to confirm the exact block to replace**

Read `apps/web/src/features/chat/Composer.tsx` lines 199-214 (the static `SUGGESTIONS` block) and lines 82-96 (the `useAgent` + state setup) to confirm the insertion points.

- [ ] **Step 2: Wire the store into the Composer**

In `apps/web/src/features/chat/Composer.tsx`:

1. Add `useAgentStore` to the imports (top of file). Add `Send as SendIcon` is already imported as `Send` — we'll reuse it. Also import `Check` and `X` (X is already imported; Check is not):

```typescript
import { Send, Square, Paperclip, Mic, Sparkles, X, Check } from 'lucide-react';
```

2. Inside the `Composer` component, after the `const { send, stop, status } = useAgent();` line, add:

```typescript
  const suggestions = useAgentStore((s) => s.suggestions);
  const selectedSuggestions = useAgentStore((s) => s.selectedSuggestions);
  const toggleSuggestion = useAgentStore((s) => s.toggleSuggestion);
  const clearSuggestions = useAgentStore((s) => s.clearSuggestions);
```

3. Add the `useAgentStore` import at the top:

```typescript
import { useAgentStore } from '@/store/agent-store';
```

- [ ] **Step 3: Replace the static SUGGESTIONS block with dynamic chip rendering**

Replace the block (lines 202-214):

```tsx
        {value.trim().length === 0 && !busy && attachments.length === 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => setValue(s)}
                className="rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {s}
              </button>
            ))}
          </div>
        )}
```

with:

```tsx
        {/* AI-generated suggestion chips (ephemeral) take priority over the
            static SUGGESTIONS fallback when present. Single mode = click sends
            immediately; multi mode = toggle + Enter sends combined text. */}
        {value.trim().length === 0 && !busy && attachments.length === 0 && (
          <div className="mb-2">
            {suggestions ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {suggestions.items.map((s) => {
                  const selected = selectedSuggestions.includes(s);
                  if (suggestions.mode === 'single') {
                    return (
                      <button
                        key={s}
                        onClick={() => send(s, model)}
                        className="group inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <span>{s}</span>
                        <Send className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100" />
                      </button>
                    );
                  }
                  return (
                    <button
                      key={s}
                      onClick={() => toggleSuggestion(s)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                        selected
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {selected && <Check className="h-3 w-3" />}
                      <span>{s}</span>
                    </button>
                  );
                })}
                <button
                  onClick={clearSuggestions}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Dismiss suggestions"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => setValue(s)}
                    className="rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
```

- [ ] **Step 4: Update submit to combine multi-mode selected suggestions with typed text**

Replace the `submit` function:

```typescript
  const submit = async () => {
    if (busy) return;
    // In multi mode, prepend any selected suggestion chips to the typed text.
    const selected = useAgentStore.getState().selectedSuggestions;
    const typed = value;
    const combinedTyped = selected.length > 0
      ? [...selected, typed].filter(Boolean).join(' ')
      : typed;
    if (combinedTyped.length > MAX_MESSAGE_LENGTH) {
      toast.error('Message too long', `Keep it under ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    const files = attachments;
    const combined = await buildMessageWithAttachments(combinedTyped, files);
    if (combined.length > MAX_MESSAGE_LENGTH) {
      toast.error(
        'Message too long',
        `Attachments push the message over ${MAX_MESSAGE_LENGTH} characters. Trim or remove some.`,
      );
      return;
    }
    send(combined, model);
    setValue('');
    setAttachments([]);
    setInterim('');
    clearSuggestions();
  };
```

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @tusk/web typecheck`
Expected: PASS.

- [ ] **Step 6: Lint**

Run: `pnpm --filter @tusk/web lint`
Expected: PASS.

- [ ] **Step 7: Run web unit tests**

Run: `pnpm --filter @tusk/web test`
Expected: PASS (the agent-store tests still pass; no Composer unit tests exist since it's a component, verified via typecheck + manual e2e).

- [ ] **Step 8: Build the web app**

Run: `pnpm --filter @tusk/web build`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add apps/web/src/features/chat/Composer.tsx
git commit -m "feat(web): render AI suggestion chips (single/multi) in Composer"
```

---

### Task 7: Full verification + push

**Files:** None (verification only)

- [ ] **Step 1: Run the full agent test suite**

Run: `cd apps/agent && uv run pytest -x`
Expected: PASS — no regressions.

- [ ] **Step 2: Run agent lint + typecheck**

Run: `cd apps/agent && uv run ruff check && uv run mypy agent`
Expected: No errors.

- [ ] **Step 3: Run shared typecheck + build**

Run: `pnpm --filter @tusk/shared typecheck && pnpm --filter @tusk/shared build`
Expected: PASS.

- [ ] **Step 4: Run web typecheck + lint + test + build**

Run: `pnpm --filter @tusk/web typecheck && pnpm --filter @tusk/web lint && pnpm --filter @tusk/web test && pnpm --filter @tusk/web build`
Expected: PASS.

- [ ] **Step 5: Manual e2e smoke test**

1. Start the agent backend: `cd apps/agent && uv run uvicorn agent.main:app --host 0.0.0.0 --port 8000 --reload`
2. Start the web frontend: `pnpm --filter @tusk/web dev`
3. Open http://localhost:5173, start a new conversation.
4. Send "create a task". The AI should respond (possibly asking for details). After the response, suggestion chips should appear above the input.
5. If the AI asks a question with choices, single-mode chips should appear — clicking one sends it immediately.
6. If multi-mode chips appear, clicking toggles selection; typing + Enter sends the combined text.
7. Reload the page — the AI suggestions should be gone (replaced by static chips when input is empty).

- [ ] **Step 6: Commit any remaining changes + push**

```bash
git push origin master
```

---

## Self-Review

**Spec coverage:**
- ✅ `agent/suggestions.py` with `generate_suggestions` → Task 2
- ✅ `SuggestionsEvent` in `schemas/events.py` → Task 1
- ✅ `emit_suggestions` in `sse_emitter.py` → Task 1
- ✅ `_generate_suggestions_node` after `_finalize_node` → Task 3
- ✅ `suggestions` variant in `StreamingEvent` union → Task 4
- ✅ `agent-store` suggestions state + actions + `applyEvent` → Task 5
- ✅ `Composer` single/multi chip rendering with static fallback → Task 6
- ✅ Ephemeral (cleared on reset/loadMessages/finalizeAssistant) → Task 5
- ✅ Best-effort (no event on failure) → Task 2 (returns None) + Task 3 (try/except)
- ✅ Single = click sends immediately → Task 6
- ✅ Multi = toggle + Enter sends combined → Task 6
- ✅ Testing: unit tests for generate_suggestions, sse_emitter, graph, agent-store → Tasks 1-5

**Placeholder scan:** No TBD/TODO/"add appropriate" — all steps have concrete code.

**Type consistency:**
- `SuggestionsEvent(mode: str, items: list[str])` matches `emit_suggestions(mode: str, items: list[str])` matches `generate_suggestions` return `{"mode": str, "items": list[str]}` matches `StreamingEvent` `{ type: 'suggestions'; mode: 'single' | 'multi'; items: string[] }` matches `agent-store` `suggestions: { mode: 'single' | 'multi'; items: string[] } | null`. ✅
- `setSuggestions`, `toggleSuggestion`, `clearSuggestions` names are consistent across Task 5 definition and Task 6 usage. ✅
