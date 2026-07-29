# Bind Tools to LLM (CRUD Fix) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire `bind_tools()` into the agent so real LLMs (gpt-4o-mini, gpt-5-mini, Claude 3.7 Sonnet via OpenRouter) can emit structured `tool_calls`, unblocking all CRUD operations.

**Architecture:** In `run_graph`, after `GraphDeps` is constructed, build the per-run `ToolContext` (via the existing `_tool_context` helper), materialize the 24 `StructuredTool` instances (via the existing `build_tools`), call `deps.llm.bind_tools(tools)`, and store the result as `deps.bound_llm`. The `_call_model_node` uses `deps.bound_llm` for invoke; the `think` node keeps using the unbound `deps.llm` (reasoning must not emit tool calls). The MockLLM path is untouched (it populates `tool_calls` directly via intent matching and ignores `bind_tools`).

**Tech Stack:** Python 3.11+, LangChain (`langchain_core`, `langchain_openai`), LangGraph, pydantic, pytest, mypy --strict, ruff.

## Global Constraints

- Strict TypeScript-equivalent on the Python side: `mypy --strict` must pass with zero errors (no `type: ignore` unless unavoidable — the astream fix must use a proper type annotation).
- `ruff check .` and `ruff format --check .` must pass.
- `pytest -q` must pass (existing MockLLM-based tests must not regress).
- The MockLLM path (`agent.llm.MockLLM`) must remain byte-for-byte identical in behavior — it populates `tool_calls` directly and must not be routed through `bind_tools`.
- The `think` node must continue to use the unbound LLM (reasoning must not emit tool calls).
- Do not reword the system prompt text in `agent/prompts.py` (it is copied verbatim from the TS source of truth).
- The Supabase schema (`packages/db/migrations/0001_initial_schema.sql`) and `TaskService` are correct — do not modify them.

---

## File Structure

All changes are in `apps/agent/agent/graph.py` and `apps/agent/tests/test_graph.py`. No new files.

- `apps/agent/agent/graph.py` — modify `GraphDeps` (add `bound_llm`, remove `_llm_tools`), modify `run_graph` (build bound LLM), modify `_call_model_node` (use bound LLM), fix mypy error in `_stream_reasoning` (type the astream loop variable).
- `apps/agent/tests/test_graph.py` — add one test verifying a real-LLM-style mock (one that emits `tool_calls` only when tools are bound via `bind_tools`) drives CRUD through the graph.

---

### Task 1: Add `bound_llm` field to `GraphDeps` and remove the unused `_llm_tools` field

**Files:**
- Modify: `apps/agent/agent/graph.py:147-170` (the `GraphDeps` dataclass)

**Interfaces:**
- Consumes: `BaseChatModel` (already imported at `apps/agent/agent/graph.py:54`).
- Produces: `GraphDeps.bound_llm: BaseChatModel | None` — set by Task 2, read by Task 3.

- [ ] **Step 1: Edit the `GraphDeps` dataclass**

In `apps/agent/agent/graph.py`, find the `GraphDeps` dataclass (lines 147-170). Replace the `_llm_tools` field (lines 169-170) with a `bound_llm` field. The field must come after `max_turns` (which has a default) so the dataclass field ordering stays valid — `bound_llm` also has a default so order among defaulted fields is fine.

Replace this block:

```python
    max_turns: int = DEFAULT_MAX_TURNS
    # Lazily-built per run; tools are materialised once the ToolContext exists.
    _llm_tools: list[dict[str, Any]] = field(default_factory=list)
```

with:

```python
    max_turns: int = DEFAULT_MAX_TURNS
    # LLM with tools bound via ``bind_tools``, built once in ``run_graph``. The
    # ``call_model`` node invokes this so the model can emit structured
    # ``tool_calls``. ``None`` for MockLLM (which emits tool_calls directly) or
    # if binding failed — ``_call_model_node`` falls back to ``llm`` in that case.
    bound_llm: BaseChatModel | None = None
```

Also remove the now-unused `field` import if it becomes unused. Check: `field` is imported from `dataclasses` at line ~47 (`from dataclasses import dataclass, field`). After removing `_llm_tools`, search the file for any other use of `field(`. If none remain, change the import to `from dataclasses import dataclass`. If other uses remain, leave the import as-is.

- [ ] **Step 2: Verify the file still parses and existing tests pass**

Run: `cd apps/agent && uv run pytest -q tests/test_graph.py`
Expected: PASS (all existing tests green — this is a pure field swap with no behavioral change yet).

- [ ] **Step 3: Verify mypy still passes (no new errors)**

Run: `cd apps/agent && uv run mypy`
Expected: same 2 pre-existing errors in `graph.py:312-313` (the astream loop) — no new errors introduced by the field change.

- [ ] **Step 4: Commit**

```bash
cd apps/agent
git add agent/graph.py
git commit -m "refactor(agent): replace unused _llm_tools with bound_llm field on GraphDeps"
```

---

### Task 2: Build the bound LLM in `run_graph`

**Files:**
- Modify: `apps/agent/agent/graph.py:853-903` (the `run_graph` function, specifically the block after `deps = GraphDeps(...)` at line 889-903)

**Interfaces:**
- Consumes: `_tool_context(deps)` (defined at `apps/agent/agent/graph.py:665-681`, returns a `ToolContext`), `build_tools(ctx)` (imported from `agent.tools.base` — currently NOT imported in graph.py; must add import), `deps.llm.bind_tools(...)` (LangChain `BaseChatModel` method).
- Produces: `deps.bound_llm` set to a `BaseChatModel` with tools bound, or `None` for MockLLM.

- [ ] **Step 1: Add the `build_tools` import**

In `apps/agent/agent/graph.py`, find the existing import block from `agent.tools` (line 79-80):

```python
from agent.tools import ALL_TOOL_SPECS
from agent.tools.base import ToolSpec
```

Add `build_tools` to the `agent.tools.base` import:

```python
from agent.tools import ALL_TOOL_SPECS
from agent.tools.base import ToolSpec, build_tools
```

- [ ] **Step 2: Add the bound-LLM construction in `run_graph`**

In `apps/agent/agent/graph.py`, find the `run_graph` function. After the `deps = GraphDeps(...)` block (which ends at line 903 with the closing `)`) and before `compiled = build_graph(deps, checkpointer=cp)` (line 905), insert:

```python
    # Bind the tool catalogue to the LLM so real models can emit structured
    # ``tool_calls``. MockLLM emits tool_calls directly via intent matching and
    # has no meaningful ``bind_tools`` override, so we skip binding for it to
    # keep the mock path identical to the pre-change behaviour. The bound LLM
    # is only used by ``_call_model_node``; the ``think`` node still uses the
    # unbound ``deps.llm`` (reasoning must not emit tool calls).
    is_mock = getattr(llm, "_llm_type", "") == "mock" or not hasattr(llm, "bind_tools")
    if not is_mock:
        ctx = _tool_context(deps)
        tools = build_tools(ctx)
        deps.bound_llm = llm.bind_tools(tools)
```

- [ ] **Step 3: Verify existing tests still pass**

Run: `cd apps/agent && uv run pytest -q tests/test_graph.py`
Expected: PASS — MockLLM is detected as mock (`_llm_type == "mock"`), so `deps.bound_llm` stays `None` and behavior is unchanged.

- [ ] **Step 4: Verify mypy passes (still only the 2 pre-existing errors)**

Run: `cd apps/agent && uv run mypy`
Expected: same 2 pre-existing errors in `graph.py:312-313` — no new errors. (`build_tools` returns `list[StructuredTool]`, `llm.bind_tools(tools)` returns `BaseChatModel` — both type-check cleanly.)

- [ ] **Step 5: Commit**

```bash
cd apps/agent
git add agent/graph.py
git commit -m "feat(agent): bind tool catalogue to LLM in run_graph

Real LLMs (gpt-4o-mini etc. via OpenRouter) need bind_tools() to emit
structured tool_calls. Without it, tool_calls is always empty and CRUD
silently no-ops. MockLLM is skipped (it emits tool_calls directly)."
```

---

### Task 3: Use `deps.bound_llm` in `_call_model_node`

**Files:**
- Modify: `apps/agent/agent/graph.py:419` (the `response = deps.llm.invoke(messages)` line inside `_call_model_node`)

**Interfaces:**
- Consumes: `deps.bound_llm` (set by Task 2), `deps.llm` (fallback).
- Produces: LLM responses that may contain `tool_calls` (read by `parse_response` at line 424, already wired).

- [ ] **Step 1: Edit the invoke call in `_call_model_node`**

In `apps/agent/agent/graph.py`, find line 419 inside `_call_model_node`:

```python
    response = deps.llm.invoke(messages)
```

Replace with:

```python
    # Use the tool-bound LLM when available so the model can emit structured
    # ``tool_calls``. Falls back to the unbound LLM for MockLLM (which emits
    # tool_calls directly) or if binding was skipped/failed.
    response = (deps.bound_llm or deps.llm).invoke(messages)
```

- [ ] **Step 2: Verify existing MockLLM tests still pass**

Run: `cd apps/agent && uv run pytest -q tests/test_graph.py`
Expected: PASS — `deps.bound_llm` is `None` for MockLLM, so `(None or deps.llm)` resolves to `deps.llm` (unchanged behavior).

- [ ] **Step 3: Commit**

```bash
cd apps/agent
git add agent/graph.py
git commit -m "feat(agent): use bound_llm in call_model node so real LLMs emit tool_calls"
```

---

### Task 4: Add a test proving a bind_tools-dependent LLM drives CRUD through the graph

This is the key regression test. It uses a mock LLM that only emits `tool_calls` when tools are bound via `bind_tools` (simulating a real LLM's behavior). Without the fix, this test fails because `tool_calls` would be empty and no tool executes. With the fix, `bind_tools` is called and the LLM emits a `create_task` call.

**Files:**
- Modify: `apps/agent/tests/test_graph.py` (append a new test class + test function at the end of the file)

**Interfaces:**
- Consumes: `run_graph` from `agent.graph`, `StubTaskService` from `agent.stub_task_service`, `SSEEventEmitter` from `agent.sse_emitter`, `BaseChatModel`/`AIMessage`/`BaseMessage`/`ChatGeneration`/`ChatResult` from `langchain_core` (all already imported in the test file), `StructuredTool` from `langchain_core.tools` (new import needed in the test file).
- Produces: a passing test that proves the bind_tools wiring works end-to-end through the graph.

- [ ] **Step 1: Add the `StructuredTool` import to the test file**

In `apps/agent/tests/test_graph.py`, find the langchain_core imports (lines 14-16):

```python
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
```

Add after them:

```python
from langchain_core.tools import StructuredTool
```

- [ ] **Step 2: Write the failing test (append at end of file)**

Append this to the end of `apps/agent/tests/test_graph.py`:

```python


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
        return "mock-bindtools-aware"

    def bind_tools(self, tools: list[StructuredTool], **kwargs: Any) -> BaseChatModel:
        # Store a copy so the instance field mutation is isolated per run.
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
        had_tool_results = any(
            getattr(m, "type", "") == "tool" for m in messages
        )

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
```

- [ ] **Step 3: Run the new test to verify it PASSES (the fix from Tasks 2-3 is already in)**

Run: `cd apps/agent && uv run pytest -q tests/test_graph.py::test_graph_bind_tools_drives_crud -v`
Expected: PASS. (If it fails with "paused not in events", the bind_tools wiring is broken — re-check Task 2.)

- [ ] **Step 4: Sanity-check the test would have FAILED before the fix**

To confirm this is a real regression test, temporarily comment out the `if not is_mock:` block added in Task 2 (the `deps.bound_llm = llm.bind_tools(tools)` lines) and re-run:

Run: `cd apps/agent && uv run pytest -q tests/test_graph.py::test_graph_bind_tools_drives_crud -v`
Expected: FAIL with "paused not in events" (proving the test catches the bug). Then **restore** the commented-out lines and re-run to confirm PASS again.

- [ ] **Step 5: Run the full test suite to confirm no regressions**

Run: `cd apps/agent && uv run pytest -q`
Expected: all tests PASS.

- [ ] **Step 6: Commit**

```bash
cd apps/agent
git add tests/test_graph.py
git commit -m "test(agent): add regression test for bind_tools-driven CRUD

Uses a bind_tools-aware mock LLM that only emits tool_calls when tools
are bound — simulating a real OpenRouter LLM. Fails before the fix
(no tool_calls → no CRUD), passes after."
```

---

### Task 5: Fix the mypy --strict errors in `_stream_reasoning`

The `async for chunk in llm.astream(...)` loop at `graph.py:312` infers `chunk: str` under `--strict` because `BaseChatModel.astream`'s return type doesn't resolve to `BaseMessageChunk` without help. Line 313 then errors on `chunk.content`. Fix with an explicit type annotation on the loop variable.

**Files:**
- Modify: `apps/agent/agent/graph.py:295-319` (the `_stream_reasoning` function's real-LLM branch)

**Interfaces:**
- Consumes: `BaseMessageChunk` from `langchain_core.messages` (must add import).
- Produces: `mypy --strict` passing clean (zero errors).

- [ ] **Step 1: Add the `BaseMessageChunk` import**

In `apps/agent/agent/graph.py`, find the langchain_core.messages import. Search the file for `from langchain_core.messages import`. It is imported locally inside `_stream_reasoning` at line 301:

```python
            from langchain_core.messages import HumanMessage, SystemMessage
```

Add `BaseMessageChunk` to that local import:

```python
            from langchain_core.messages import BaseMessageChunk, HumanMessage, SystemMessage
```

(Using the local import is fine — it matches the existing style in that function and avoids adding a top-level import for a type only used in one branch.)

- [ ] **Step 2: Annotate the astream loop variable**

In `apps/agent/agent/graph.py`, find line 312 inside `_stream_reasoning`:

```python
            async for chunk in llm.astream([system, human]):
                delta = chunk.content if isinstance(chunk.content, str) else ""
```

Replace with:

```python
            async for chunk in cast("AsyncIterator[BaseMessageChunk]", llm.astream([system, human])):
                delta = chunk.content if isinstance(chunk.content, str) else ""
```

`AsyncIterator` is already imported at the top of the file (line 28: `from collections.abc import AsyncIterator`). `cast` is already imported (line 30: `from typing import Any, cast`).

- [ ] **Step 3: Verify mypy passes clean**

Run: `cd apps/agent && uv run mypy`
Expected: zero errors (the 2 pre-existing errors at lines 312-313 are now resolved).

- [ ] **Step 4: Verify ruff passes**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check .`
Expected: all checks pass.

- [ ] **Step 5: Verify the full test suite still passes**

Run: `cd apps/agent && uv run pytest -q`
Expected: all tests PASS (the cast is a no-op at runtime; behavior unchanged).

- [ ] **Step 6: Commit**

```bash
cd apps/agent
git add agent/graph.py
git commit -m "fix(agent): resolve mypy --strict errors in _stream_reasoning astream loop

Annotate the astream loop variable as AsyncIterator[BaseMessageChunk]
so chunk.content resolves correctly under --strict."
```

---

### Task 6: Final verification

**Files:** none (verification only)

- [ ] **Step 1: Run the complete agent verification suite**

Run:
```bash
cd apps/agent
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest -q
```
Expected: all pass — ruff clean, mypy zero errors, all tests green.

- [ ] **Step 2: Run the web verification suite (confirm no web-side regression from the model-switcher work)**

Run:
```bash
pnpm --filter @tusk/shared build
pnpm --filter @tusk/web typecheck
pnpm --filter @tusk/web build
```
Expected: all pass.

- [ ] **Step 3: Manual smoke test with a real LLM**

Prerequisite: the agent and web dev servers are running (`make agent-dev` + `pnpm --filter @tusk/web dev`), and `apps/agent/.env` has a valid `TUSK_OPENROUTER_API_KEY`.

1. Open http://localhost:5173, start a conversation.
2. Select "GPT-4o mini" in the model switcher.
3. Send: "Create a task to finish my proposal tomorrow at 3 PM"
4. Expected: the "Thinking…" panel streams reasoning in real time, then a tool card appears for `create_task` (validated → executing → success), then the assistant confirms in one sentence.
5. Check the Supabase `tasks` table — the row should exist with the correct title and due_date.

- [ ] **Step 4: Commit any remaining changes (if the smoke test surfaced fixes)**

If the smoke test revealed issues that required code changes, commit them. Otherwise skip this step.
