# Bind tools to the LLM so CRUD actually executes

Date: 2026-07-29
Status: Approved

## Problem

Asking the agent to create, read, update, delete, or complete tasks does nothing.
The LLM responds with prose (or nothing) and no tool ever runs.

## Root cause

The `call_model` node in `apps/agent/agent/graph.py` calls
`deps.llm.invoke(messages)` with **no tools bound**. Tools are described only as
text in the system prompt (`build_system_prompt` appends a
`- name (permission): description` catalogue), but the LLM has no structured
tool schema to emit `tool_calls`.

The parser (`apps/agent/agent/parser.py`) reads `ai_message.tool_calls`, which
LangChain only populates when tools are bound via `bind_tools()`. Since they are
never bound, `tool_calls` is always empty -> `_should_continue` returns
`"finalize"` -> `_execute_tools_node` never runs -> CRUD never executes.

The MockLLM works because it populates `tool_calls` directly via intent matching
(bypassing `bind_tools`). That is why the test suite passes but real LLMs
(gpt-4o-mini via OpenRouter) cannot call tools. The `GraphDeps._llm_tools` field
(line 170, comment: "Lazily-built per run; tools are materialised once the
ToolContext exists") shows this was the intended design but was never wired up.

The Supabase schema (`packages/db/migrations/0001_initial_schema.sql`) matches
the `TaskService` column names exactly, so the database layer is fine. The
executor, tools, and TaskService are all correctly wired (tests pass) -- the
only broken link is the LLM<->tools binding.

## Approach

Bind the existing tool catalogue to the LLM via LangChain's `bind_tools()` in
`run_graph`, so real LLMs can emit structured `tool_calls` that the parser
already knows how to read. The MockLLM path is untouched (it populates
`tool_calls` directly via intent matching and ignores `bind_tools`).

Rejected alternatives:
- Binding lazily inside `_call_model_node` -- mixes tool-materialization concern
  into the model node.
- Building raw OpenAI function schemas from `ToolSpec`s -- reinvents what
  `StructuredTool` + `bind_tools` already do.

## Changes

### 1. `GraphDeps` gets a `bound_llm` field
File: `apps/agent/agent/graph.py`

- New field: `bound_llm: BaseChatModel | None = None`
- The unbound `llm` stays for the `think` node (reasoning must not emit tool
  calls).
- The existing `_llm_tools` field (line 170) is removed -- it was a placeholder
  for exactly this and was never used.

### 2. `run_graph` builds the bound LLM once
File: `apps/agent/agent/graph.py`, after `deps` is constructed (~line 904)

- Call the existing `_tool_context(deps)` helper to build a `ToolContext`.
- Call `build_tools(ctx)` to materialize the 24 `StructuredTool` instances.
- Call `deps.llm.bind_tools(tools)` and store the result as `deps.bound_llm`.
- Guard: only bind if the LLM is not a MockLLM (MockLLM has no `bind_tools`
  override and would no-op, but skipping it keeps the mock path identical to
  today). Detect via the same mock check used in `_stream_reasoning`
  (`getattr(llm, "_llm_type", "") == "mock" or not hasattr(llm, "astream")`).

### 3. `_call_model_node` uses `deps.bound_llm`
File: `apps/agent/agent/graph.py`, line 419

- Change `response = deps.llm.invoke(messages)` to
  `response = (deps.bound_llm or deps.llm).invoke(messages)`.
- Fallback to `deps.llm` if `bound_llm` is None (defensive; should never happen
  post-fix).

### 4. mypy fix in `_stream_reasoning`
File: `apps/agent/agent/graph.py`, lines 312-313

The `async for chunk in llm.astream(...)` loop infers `chunk: str` because
`BaseChatModel.astream`'s return type does not resolve under `--strict`. Fix by
explicitly typing the loop variable as `BaseMessageChunk` (imported from
`langchain_core.messages`) so `chunk.content` resolves correctly. This is the
proper fix, not `type: ignore`.

## What does NOT change

- `build_system_prompt` still appends the text catalogue (harmless; gives the
  model natural-language context about each tool).
- The executor, validator, TaskService, tools, parser, and SSE emitter are all
  unchanged -- they were already correct (tests pass).
- The `think` node still uses the unbound LLM.
- The MockLLM path is byte-for-byte identical.

## Testing

- `make agent-test` -- existing CRUD/lifecycle/bulk tests must still pass (they
  use MockLLM, which ignores `bind_tools`).
- `make agent-typecheck` -- mypy --strict must pass clean (zero errors,
  including the astream fix).
- `make agent-lint` -- ruff must pass.
- Manual: with the agent + web running and a real OpenRouter key, send
  "create a task to finish my proposal tomorrow at 3 PM" and confirm a tool
  call fires, the task appears in Supabase, and the UI shows the tool card +
  confirmation.

## Risk

Low. The only behavioral change for real LLMs is that they can now emit
`tool_calls` -- which is the entire point. The MockLLM path is unchanged. If
`bind_tools` fails for any reason, the fallback `deps.llm` preserves today's
(broken) behavior rather than crashing.
