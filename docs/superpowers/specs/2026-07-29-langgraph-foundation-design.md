# LangGraph Foundation — Python Orchestration with Contract Preservation

**Sub-project 1 of the LangChain/LangGraph migration.**
**Date:** 2026-07-29
**Status:** Design — pending user review

## Purpose

Replace the existing TypeScript agent harness (`packages/shared/src/ai/`) with a
Python LangGraph orchestration service that **preserves 100% of the existing chat
experience and every current behavior**, while establishing the durable-workflow
foundation that later sub-projects (supervisor/worker topology, vector memory, new
domain worker agents, LangSmith tracing, MCP tools, HITL interrupts) build on.

This sub-project is scoped to **only** the foundation + the migration of the
existing 24 task-management tools. No new product domains (calendar, notes, email,
docs, web research, RAG, analytics, automation, UI actions) are built here — those
are separate sub-projects with their own specs.

## Non-goals (explicitly out of scope for this sub-project)

- Supervisor agent / multi-worker topology (Sub-project 2).
- Vector / semantic long-term memory (Sub-project 3).
- New domain worker agents (Sub-projects 4.x).
- LangSmith tracing, structured-logging overhaul, token analytics UI (deferred).
- MCP server tool integration (deferred).
- Human-in-the-loop interrupts / approval flows (deferred).
- Removing the TypeScript harness — it is kept as the **parity oracle** during this
  sub-project and removed in a later cleanup.

## Success criteria

1. The React frontend (`apps/web`) reaches the agent through the **same URL**
   (`${supabaseUrl}/functions/v1/agent-run`) with **zero component, layout, styling,
   store, hook, or config changes**. The edge function is rewritten as a thin proxy.
2. The SSE event stream emitted to the browser is **byte-for-byte contract-identical**
   to today's: the exact `StreamingEvent` union (`text`, `paused`, `tool`, `resumed`,
   `done`, `error`) plus the terminal `result` event, in the same order, with the
   same field names and types, consumed unchanged by `agent-store.applyEvent` and
   `agent-client.runAgentStream`.
3. All 24 existing task-management tools behave identically: same names, same
   argument schemas, same permission classifications, same retry policies, same
   outputs, same rollback semantics.
4. The agentic loop preserves the current control flow exactly: max-turns cap,
   duplicate-call deduplication (cross-turn `seen_calls` + intra-turn
   `recentCalls`), all-failed break, all-duplicate break, parse-error feedback,
   validation/permission gating, retry-with-timeout, best-effort rollback,
   telemetry/cost accounting, message persistence.
5. OpenRouter remains the LLM provider via LangChain `ChatOpenAI` pointed at the
   OpenRouter base URL, with streaming and tool-calling.
6. A Postgres-backed LangGraph checkpointer persists graph state per turn — the
   durability foundation (no HITL/interrupt surface exposed to users yet).
7. Parity tests prove the Python service emits event sequences matching the TS
   harness for representative turns. The existing TS Vitest suite remains green
   (frontend/shared untouched). The existing Playwright e2e suite passes through
   the edge proxy.

## Approaches considered

**A. LangGraph prebuilt `create_react_agent` + streaming adapter.** Least code,
fastest. Rejected: the prebuilt loop semantics do not map 1:1 to the current custom
loop (duplicate dedup, all-failed/all-duplicate break, permission confirmation,
pause/resume tool-card timing). High behavioral-drift risk → violates "preserve 100%."

**B. Hand-built LangGraph `StateGraph` mirroring the current Dispatcher.**
*Chosen.* Full control to guarantee parity; clean seams for permissions/retry/
rollback; the state machine *is* the durable-workflow foundation later sub-projects
need. More code than A, but parity is the whole point of this sub-project.

**C. LangChain `AgentExecutor` wrapped in LangGraph.** Rejected: two loop
abstractions to reconcile, muddled ownership, legacy-ish.

## Architecture

### High-level data flow (after this sub-project)

```
Browser (React, unchanged)
  │  CRUD direct → Supabase (RLS)            [unchanged]
  │  SSE POST { conversationId, message }
  ▼
Supabase Edge Function (agent-run)           [REWRITTEN as thin proxy]
  │  verify JWT → extract userId
  │  forward { conversationId, message, userId } to Python service
  │  pipe SSE byte stream back to browser
  ▼
Python LangGraph service (apps/agent)        [NEW]
  │  FastAPI POST /agent/run → SSE
  │  LangGraph StateGraph (hand-built, mirrors TS Dispatcher)
  │    ├── ChatOpenAI → OpenRouter (streaming + tools)
  │    ├── 24 StructuredTools (Pydantic) → Python TaskService
  │    ├── Memory (short-term + long-context summary)
  │    ├── Validator / Permissions / Retry / Timeout / Rollback
  │    ├── SSEEventEmitter (the contract adapter)
  │    └── Postgres checkpointer (Supabase DB)
  ▼
Supabase (Postgres + RLS)                    [unchanged schema]
```

### Deployment & runtime

- New `apps/agent/` Python package: **FastAPI** app, **uvicorn** for dev,
  container image for prod (self-hosted runner — long-lived process).
- The edge function (`supabase/functions/agent-run/index.ts`) is rewritten as a
  **thin streaming proxy**: keep JWT verification, then forward the authenticated
  request to the Python service and pipe the SSE byte stream back unmodified.
- The Python service address is read by the edge function from a secret
  `AGENT_SERVICE_URL` (e.g. `http://apps-agent:8000` in compose, or a public
  HTTPS endpoint). Never hardcoded.
- LangGraph graph compiled with a **Postgres checkpointer** using the existing
  Supabase Postgres connection (a dedicated `langgraph_checkpoints` table; does
  not touch the app schema). This is the durability foundation — no interrupt/HITL
  surface is exposed to users in this sub-project.

### Trust boundary (pinned decision)

The edge function verifies the Supabase JWT and extracts `userId` (unchanged from
today). It forwards the request to the Python service with two headers:
`x-tusk-user-id: <userId>` and `x-tusk-jwt: <original bearer>`. The Python service
**re-verifies the JWT** against the Supabase JWKS (defense in depth) and asserts
the verified subject matches `x-tusk-user-id`. This keeps the security posture
equivalent to today (edge = auth gate) while not blindly trusting a header. The
JWKS is cached with a 10-minute TTL. If the Python service and edge function are
deployed in the same private network with no ingress, the re-verification is still
performed — it is cheap and prevents header-spoofing bugs.

### The SSE contract adapter (the critical risk)

A single module, `apps/agent/agent/sse_emitter.py`, owns emitting the exact
`StreamingEvent` union + terminal `result`. It is the **only** module that
serializes SSE frames, and it is the seam guaranteeing zero UI changes.

The contract (verbatim from the TS `StreamingEvent` union and the edge function's
terminal `result` frame):

| Event | Shape | When emitted |
|-------|-------|--------------|
| `text` | `{ "type": "text", "delta": "<str>" }` | Each streamed text delta from the model. |
| `paused` | `{ "type": "paused", "reason": "tool_calls" }` | Once, after a model turn ends with tool calls and before any tool executes. |
| `tool` | `{ "type": "tool", "toolName": "<str>", "status": "validated"\|"executing"\|"success"\|"failed", "message"?: "<str>" }` | Per tool, per stage. `validated` then `executing` then `success` or `failed`. |
| `resumed` | `{ "type": "resumed" }` | Once, after all tools in a turn finish, before the next model turn streams. |
| `done` | `{ "type": "done", "content": "<str>" }` | Once, when the graph reaches a final answer via no-tool-calls, all-failed, or all-duplicate break. `content` is the buffered assistant text. **Not** emitted on maxTurns exhaustion (matching the TS harness, where the loop falls out without calling `done()`). The frontend ignores `done.content` (uses `result.assistantText`), so this quirk has no UI effect — but is preserved for byte-for-byte parity. |
| `error` | `{ "type": "error", "message": "<str>" }` | On uncaught failure. |
| `result` (terminal) | `{ "type": "result", "assistantText": "<str>", "toolCalls": [...], "executionResults": [...], "correlationId": "<str>", "turns": <int>, "model": "<str>" }` | Exactly once, as the last frame. Matches `DispatchResult` (+ optional token/cost fields the frontend ignores). |

Wire format: each event is `data: <json>\n\n` (Server-Sent Events), UTF-8, exactly
as the edge function emits today. The proxy must not buffer, reformat, or reorder
frames.

This module is the most heavily tested component (see Testing).

### LangGraph state machine (mirrors `Dispatcher`)

`AgentState` (TypedDict, persisted by the checkpointer):

```python
class AgentState(TypedDict):
    user_id: str
    conversation_id: str
    correlation_id: str
    user_text: str
    messages: list[BaseMessage]            # LangChain message history
    turns: int
    seen_calls: set[str]                   # cross-turn dedup: "name:jsonArgs"
    tool_calls: list[ToolCallRecord]       # accumulated ToolCall domain records
    results: list[ExecutionResult]         # accumulated executor results
    assistant_text: str
    total_prompt_tokens: int
    total_completion_tokens: int
    last_model: str
    # memory layers
    long_context_summary: str | None
    application: ApplicationMemory
    recent_tool_calls: list[ToolCallRecord]
    recent_errors: list[str]
    preferences: UserPreferences | None
```

Graph (compiled `StateGraph`):

```
START → init → call_model → should_continue
                              ├─ (no tool calls) → finalize → END
                              ├─ (turns >= maxTurns) → finalize → END
                              └─ (tool calls) → execute_tools → call_model  [loop]
```

Nodes:

- **`init`** — load conversation history from Supabase `messages`, persist the new
  user message (best-effort, mirroring `dispatcher.dispatch` step 1), seed memory
  layers, generate `correlation_id = "corr_<ms>_<rand6>"`.
- **`call_model`** — build context (system prompt + long-context summary +
  messages + tool schemas), invoke `ChatOpenAI.stream` bound with tools, feed text
  deltas to `SSEEventEmitter.emit_text`, accumulate the assistant message. On turn
  end with tool calls → emit `paused`. Replicates `Dispatcher` turn body.
- **`should_continue`** (conditional edge) — replicates the break conditions. The
  `done` event is emitted at the break point (not in `finalize`), matching TS:
  - no tool calls → emit `done` → `finalize`
  - `turns >= maxTurns` (default 10) → `finalize` **without** emitting `done`
  - else → `execute_tools`
- **`execute_tools`** — for each parsed tool call, in order:
  1. If parse error → append a `tool`-role error message ("Invalid JSON: ..."),
     set `turn_had_failure`, continue. (No `tool` event emitted for parse errors,
     matching TS which only emits `tool` events for validated/executing/success/
     failed stages of *executable* calls.)
  2. Compute `call_key = f"{name}:{json.dumps(raw_args)}"`. If in `seen_calls` →
     append "Already executed: ..." tool message, skip. (No `tool` event.)
  3. Add to `seen_calls`. Run the executor: validate (Pydantic + permissions +
     intra-turn `recent_calls` dedup) → emit `tool` {validated} → emit `tool`
     {executing} → retry-with-timeout → emit `tool` {success|failed}. Record the
     `ToolCall` domain record and `ExecutionResult`. Append a `tool`-role message
     with the result or error (using `ErrorRecovery.classify` semantics:
     validation failure → "retry_with_feedback" message; other failure → error
     string; success → JSON of result).
  4. Track `turn_had_failure` and `all_duplicates`.
  - After the loop: if `turn_had_failure` **and** every call in this turn failed
    → emit `done` and go to `finalize` (matches TS `allResults.slice(-n).every(!ok)`).
    If `all_duplicates` → emit `done` and go to `finalize`. Else emit `resumed`
    and loop back to `call_model`.
- **`finalize`** — format the final assistant text (replicate
  `ResponseFormatter.format`), persist the final assistant message, emit the
  terminal `result` frame, log telemetry. (`done` was already emitted at the
  break point — except maxTurns, see above.)

The graph is invoked with `graph.astream(state, config={"configurable": {"thread_id": conversation_id}})`
so the checkpointer keys state per conversation — the durability foundation.

### Tools (24) → LangChain `StructuredTool` + Pydantic

Each existing tool becomes one Pydantic input model + one `StructuredTool`. The
Pydantic models mirror the existing Zod schemas **1:1** (field names, types,
defaults, min/max constraints, enums). A registry factory builds the LangChain
tool list in the same registration order as `allTools`.

The 24 tools, grouped as in the TS source:

- **CRUD:** `create_task`, `get_task`, `get_tasks`, `update_task`, `delete_task`
- **Lifecycle:** `complete_task`, `uncomplete_task`, `archive_task`,
  `restore_task`, `duplicate_task`
- **Bulk:** `bulk_create`, `bulk_complete`, `bulk_delete`, `bulk_archive`,
  `bulk_assign_labels`, `bulk_change_category`, `bulk_change_priority`
- **Analysis (read):** `search_tasks`, `filter_tasks`, `sort_tasks`,
  `summarize_tasks`, `schedule_tasks`, `suggest_priorities`, `estimate_duration`

Each tool preserves: `name`, `description` (verbatim), `permission`
(`read`/`write`/`bulk`/`destructive`), `retry` overrides
(`{maxAttempts, backoffMs}`) where the TS tool sets them, and the same
`execute(args, ctx) -> result` behavior calling the Python `TaskService`.
Output Pydantic models are defined for documentation / future structured-output
use but are not enforced at runtime (matching TS, where `outputSchema` is
declarative).

Permission policy defaults replicate `defaultPolicy` (allowDestructive,
allowBulk, bulkMaxEntities). The `requiresConfirmation` path is preserved in the
data model but, as today, no HITL UI surface is added in this sub-project.

### Python `TaskService` → Supabase

`apps/agent/agent/task_service.py` implements the full `TaskService` interface
(every method in the TS `TaskService` interface, all `userId`-scoped) using
`supabase-py` with the service-role key — mirroring the edge function's admin
client. This is a thin adapter over the existing Postgres schema; **no schema
changes, no business-logic duplication** beyond what the adapter requires. RLS is
bypassed by the service-role key, with explicit `user_id` scoping in queries
exactly as the TS `SupabaseTaskService` does.

### LLM: OpenRouter via LangChain `ChatOpenAI`

```python
llm = ChatOpenAI(
    model=OPENROUTER_MODEL,                 # default "openai/gpt-4o-mini"
    base_url=OPENROUTER_BASE_URL,           # "https://openrouter.ai/api/v1"
    api_key=OPENROUTER_API_KEY,
    streaming=True,
)
llm_with_tools = llm.bind_tools(tools)
```

- Token usage read from `response.usage_metadata` → telemetry accumulators.
  Parity-checked against OpenRouter's `usage` fields in tests.
- Fallback models wired via `llm.with_fallbacks([primary, cheaper])` — config-driven,
  defaulted to a single model in this sub-project (no fallback configured unless
  env provides one). Cost optimization / model routing is a later sub-project.

### Memory

Replicates `MemoryManager`:
- short-term: conversation messages (loaded from / persisted to Supabase
  `messages`).
- long-context summary: when estimated token cost exceeds `CONTEXT_TOKEN_BUDGET`,
  fold older messages into a summary via an injected summariser (LLM-backed in
  production, deterministic mock in tests). Keep most-recent ~25%.
- application memory, recent tool calls (last 20), recent errors (last 10),
  preferences — same semantics as TS.

The LangGraph checkpointer adds turn-level state persistence on top (durability
foundation). The user-visible memory behavior (what gets summarized, when) matches
the TS harness.

### Observability (minimal, this sub-project)

- The existing `recordToolCall` / `recordExecutionLog` Supabase writes are
  replicated (best-effort, never fail a tool because logging failed) — preserving
  the current ObservabilityView data source.
- Structured logging to stdout (JSON lines) for service-level diagnostics.
- **No** LangSmith integration in this sub-project (deferred). The LangGraph
  tracing hooks are left as obvious extension points (a single `set_handler`
  seam) so Sub-project 5 can add LangSmith without rework.

## Repo / build changes

- **New:** `apps/agent/` — `pyproject.toml`, `apps/agent/agent/` package
  (FastAPI app, graph, tools, service, sse_emitter, memory, etc.), `tests/`,
  `Dockerfile`.
- **Rewrite:** `supabase/functions/agent-run/index.ts` → thin streaming proxy.
  The esbuild edge-bundle script (`packages/shared/scripts/bundle-edge.mts`) is
  no longer needed for the agent path; it is left in place (the TS harness is
  kept as the parity oracle) but the edge function no longer imports from it.
- **Keep (deprecated, parity oracle):** `packages/shared/src/ai/` — unchanged,
  still builds, tests still run. Removal is a later cleanup sub-project.
- **Build orchestration:** turbo cannot build Python. Add a `Makefile` (or
  `justfile`) with targets `agent-dev`, `agent-test`, `agent-lint`, `agent-build`
  and a root `package.json` script `agent:test` that shells out. Update
  `AGENTS.md` with the Python toolchain section (Python >= 3.11, `uv` for env
  management, `pytest`, `ruff`).
- **Env:** add `AGENT_SERVICE_URL` to the edge function secrets and
  `.env.example`. The Python service reads `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_ISSUER` / JWKS URL,
  `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL`.

## Testing strategy

### Python unit tests (pytest)

- **`MockLLM`** — port of `MockLLMClient`: deterministic, parses natural language
  into tool calls without an API key. Used by every harness test.
- **`StubTaskService`** — in-memory implementation of `TaskService` for tests
  (port of `InMemoryTaskService`).
- Tool tests: each of the 24 tools tested against `StubTaskService` with the same
  cases the TS Vitest suite covers.
- Graph tests: the agentic loop tested in isolation (plain answer, single tool,
  multi-turn tools, parse error, validation error, duplicate call, all-failed
  break, all-duplicate break, max-turns break).
- `SSEEventEmitter` tests: assert exact event sequences and wire format.

### Parity tests (the oracle)

- A dedicated `tests/parity/` suite runs representative turns through the Python
  graph (with `MockLLM` + `StubTaskService`) and asserts the emitted SSE event
  **sequence** matches the sequence the TS `Dispatcher` produces for identical
  inputs. The TS Vitest tests (`packages/shared/src/ai/**/*.test.ts`) are the
  parity oracle — golden event sequences are captured from the TS harness and
  checked into `tests/parity/golden/`.
- Cases: plain answer; single `create_task`; multi-turn (`get_tasks` →
  `complete_task`); validation failure → model correction; duplicate call
  suppression; all-failed break; max-turns break.
- Token/cost fields are asserted present and structurally correct (exact values
  are mock-dependent).

### Frontend / e2e (unchanged)

- `pnpm test` (TS Vitest) stays green — frontend and `packages/shared` are
  untouched.
- `pnpm test:e2e` (Playwright) passes through the edge proxy with the Python
  service running. The 5 existing e2e tests are the end-to-end parity gate.

### Manual verification

- Chat → tool call → UI refresh: streaming text + tool cards render identically.
- Conversation history reload shows persisted messages.
- Analytics view still populates from `execution_logs` / `tool_calls`.

## Risks & mitigations

| Risk | Mitigation |
|------|------------|
| **Streaming parity** (top risk) — LangGraph `astream_events` differs from the frontend's `StreamingEvent` union. | Dedicated `SSEEventEmitter` is the only serialization point; golden parity tests assert event sequences against the TS oracle. |
| **Tool-call chunk timing** — OpenRouter streams tool args in fragments; `paused`/`tool`/`resumed` must match the TS pause-before-execute semantics. | `call_model` emits `paused` only after the streamed turn completes with tool calls (not mid-stream); `execute_tools` emits `tool` stages around execution; `resumed` only after the turn's tools finish. Mirrors `StreamingManager` pause/resume exactly. |
| **Edge proxy streaming** — must pipe chunks without buffering. | Deno `ReadableStream` pipes the upstream `Response.body` directly; a unit test asserts no buffering by checking chunk boundaries. |
| **JWT re-verification** — JWKS fetch latency / key rotation. | JWKS cached 10 min; fallback to accepting `x-tusk-user-id` only when an env flag `AGENT_TRUST_EDGE=1` is set and the network is private (documented). Default: re-verify. |
| **Token/cost accounting drift** — LangChain `usage_metadata` vs OpenRouter `usage`. | Parity test asserts `promptTokenCount`/`completionTokenCount`/`totalTokenCount` match for a known mock response. |
| **Python in a pnpm/turbo monorepo** — turbo won't manage Python. | Separate `Makefile` targets + root pnpm script; documented in `AGENTS.md`. CI runs both `pnpm test` and `make agent-test`. |
| **`schedule_tasks` / `summarize_tasks` date logic** — non-trivial scope-range logic must be ported exactly. | Ported verbatim with unit tests covering each `scope` value; parity test includes a `summarize_tasks` turn. |

## Open questions for review

None expected — all decisions above are pinned. If the reviewer disagrees with the
JWT re-verification default or the "keep TS harness as oracle" choice, raise it
before plan writing.

## Transition

On approval, this spec hands off to the **writing-plans** skill to produce a
task-by-task implementation plan saved to
`docs/superpowers/plans/2026-07-29-langgraph-foundation.md`.
