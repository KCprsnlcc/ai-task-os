# Architecture

Tusk is an AI-native task manager where a Large Language Model operates the
application through a structured **Agent Harness**. This document describes the
system's components, data flow, the two harness implementations, the SSE wire
contract, the tool catalogue, the database schema, and the extension points.

## High-level data flow

```
Browser (React)
  │
  │  CRUD (direct, RLS-scoped via anon key + JWT)
  ├──────────────────────────────► Supabase (Postgres + RLS)
  │
  │  SSE (text/event-stream)
  ▼
Supabase Edge Function (agent-run)        ── verifies JWT, forwards
  │
  │  SSE (text/event-stream) + x-tusk-jwt / x-tusk-user-id headers
  ▼
Python Agent Service (FastAPI + LangGraph) ── re-verifies JWT via JWKS (defense in depth)
  │
  ├── LangGraph StateGraph (init → think → call_model → execute_tools → finalize → suggestions)
  ├── 24 tools (CRUD, lifecycle, bulk, analysis) bound via LangChain `bind_tools`
  ├── Memory / ContextBuilder / Validator / Executor / ErrorRecovery / Formatter
  ├── LLMClient ──► OpenRouter  [or MockLLM in tests]
  └── TaskService ──► Supabase (service-role key, bypasses RLS, scopes by userId)
```

The browser never sees the OpenRouter API key or the service-role key. CRUD
operations go directly to Supabase via the anon key + user JWT (RLS enforces
per-user isolation). AI agent requests go to the edge function, which verifies
the JWT and proxies the SSE stream to the Python agent; the agent re-verifies
the JWT via Supabase's JWKS (defense in depth) and runs the LangGraph harness
with the service-role key, streaming text deltas, thinking steps, tool-call
cards, a final structured result, and follow-up suggestion chips back via SSE.

## Monorepo layout

```
tusk/
├── apps/
│   ├── agent/                          # Python LangGraph agent service (production harness)
│   │   ├── agent/
│   │   │   ├── main.py                 # FastAPI app: POST /agent/run → SSE stream
│   │   │   ├── graph.py                # LangGraph StateGraph (the agentic loop)
│   │   │   ├── auth.py                 # JWT re-verification via Supabase JWKS
│   │   │   ├── config.py               # pydantic-settings (TUSK_* env), ALLOWED_MODELS
│   │   │   ├── checkpointer.py         # PostgresSaver for cross-run durability
│   │   │   ├── llm.py                  # build_llm (OpenRouter via ChatOpenAI) + MockLLM
│   │   │   ├── memory.py / context.py / parser.py / formatter.py
│   │   │   ├── executor.py / retry.py / error_recovery.py / permissions.py
│   │   │   ├── validator.py / prompts.py / suggestions.py / sse_emitter.py
│   │   │   ├── task_service.py         # SupabaseTaskService (service-role)
│   │   │   ├── stub_task_service.py    # in-memory stub for tests
│   │   │   ├── schemas/                # domain.py (Pydantic), events.py (SSE models)
│   │   │   └── tools/                  # 24 ToolSpecs + base (ToolContext, build_tools)
│   │   ├── tests/                      # pytest unit + parity/golden tests
│   │   ├── Dockerfile                  # multi-stage production image (port 8000)
│   │   └── pyproject.toml              # uv-managed deps
│   └── web/                            # React 19 frontend
│       └── src/
│           ├── App.tsx                 # Shell + routing (auth-gated)
│           ├── main.tsx                # Entry
│           ├── components/
│           │   ├── ui/                 # shadcn-style primitives (Radix + Tailwind)
│           │   ├── layout/             # Sidebar, CommandPalette, Toaster, NotificationBell
│           │   └── brand/              # TuskLogo
│           ├── features/
│           │   ├── tasks/              # TaskView, TaskList, TaskItem, Toolbar, Kanban, Calendar, Inspector
│           │   ├── chat/               # ChatPanel, MessageItem, Composer, ChainOfThought, ToolExecutionScreen, Markdown
│           │   ├── analytics/          # AnalyticsView
│           │   ├── activity/           # ActivityView
│           │   ├── observability/      # ObservabilityView (tool-call + telemetry)
│           │   ├── settings/           # SettingsView
│           │   └── auth/               # LoginPage, useAuth
│           ├── hooks/                  # use-tasks, use-agent, use-observability, use-keyboard, query-provider
│           ├── store/                  # 5 Zustand stores (theme, notification, settings, conversation, agent)
│           └── lib/                    # agent-client (SSE), supabase-client, supabase-task-service, env, utils
├── packages/
│   ├── shared/                         # Framework-agnostic core (TS) — reference harness
│   │   └── src/
│   │       ├── schemas/                # Zod schemas (domain + tool args + JSON schema)
│   │       ├── ai/                      # The reference TS Agent Harness (19 modules)
│   │       ├── services/               # SupabaseTaskService (production)
│   │       ├── testing/                # InMemoryTaskService (tests only)
│   │       ├── constants.ts            # priorities, models, token budgets, retry policy
│   │       └── index.ts                # public barrel
│   └── db/                             # Supabase SQL migrations
│       └── migrations/
│           ├── 0001_initial_schema.sql
│           ├── 0002_rls.sql
│           └── 0003_user_id_defaults.sql
└── supabase/
    └── functions/agent-run/            # Deno edge function (JWT verify + SSE proxy)
        ├── index.ts
        ├── deno.json
        └── edge-bundle.js              # bundled @tusk/shared (built by `pnpm build:edge`)
```

## Two harnesses, one contract

The codebase contains **two** implementations of the same agent loop. They are
kept in lockstep by parity tests.

### Production harness — `apps/agent` (Python / LangGraph)

A LangGraph `StateGraph` is the central orchestration. Per-run dependencies
(the LLM, the `TaskService`, the SSE emitter, the user/conversation ids) are
captured in node closures so the graph is fully wired for a single dispatch.

Graph topology (mirrors the TS `Dispatcher.dispatch` loop 1:1):

```
START
  → init            (load history, persist user msg, seed memory, gen corr id)
  → think           (chain-of-thought reasoning, emit `thinking` SSE event)
  → call_model      (build context, call LLM, stream text deltas, emit `paused`)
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
```

**Parity quirk:** the terminal `done` SSE event is emitted on
no-tool-calls / all-failed / all-duplicate breaks, but **NOT** on `maxTurns`
exhaustion. The max-turns check lives on the edge after `execute_tools` (not
after `call_model`) so the final turn's tools still execute before the loop
exits, matching the TS `while (turns < maxTurns)` semantics exactly.

`run_graph` is the high-level entry point: it constructs all harness modules,
binds the tool catalogue to the LLM via `bind_tools` (skipped for `MockLLM`),
builds the graph, compiles it with a checkpointer, and drives it to completion
via `astream`. SSE events are emitted inside the node closures as the graph
executes.

### Reference harness — `packages/shared/ai` (TypeScript)

The original TS harness (`Dispatcher`, `ToolRegistry`, `StreamingManager`,
`MemoryManager`, `ContextBuilder`, `Validator`, `Executor`, `ErrorRecovery`,
`ResponseFormatter`, `Planner`, `Telemetry`, `PermissionManager`,
`PluginManager`, `OpenRouterClient`, `MockLLMClient`, 12 tools). It is
framework-agnostic (no React/DOM/Node imports) and is exercised by the Vitest
suite. It is **not** wired into the production request path; it is kept as the
source of truth for the SSE wire contract and the golden event sequences used
by the parity tests.

### Parity tests — `apps/agent/tests/parity/test_parity.py`

Golden SSE event sequences captured from the TS harness are replayed through
the Python `run_graph` with the appropriate `MockLLM` variant +
`StubTaskService` seed state. For each golden file the test asserts:

1. The event **type** sequence matches exactly (ids, timestamps, token counts
   and other non-deterministic fields are NOT compared byte-for-byte).
2. The terminal `result` event's `turns` matches (fully deterministic).
3. The terminal `result` event's `assistantText` matches after normalising the
   per-tool error detail (Zod and Pydantic emit different min-length /
   not-found wording; only the structure is compared).

Four golden cases require `MockLLM` variants that force a specific behaviour
the default intent-matching mock cannot express (all-failed break, duplicate
call, max-turns break, validation error). This is the core regression gate for
any change to either harness.

## The Python agent modules (`apps/agent/agent`)

| Module | Responsibility |
| ------ | -------------- |
| `main.py` | FastAPI app. `POST /agent/run` translates a request into a LangGraph dispatch (`run_graph`) and streams SSE back via `sse-starlette`. CORS is dev-only (the edge function proxies in prod). |
| `graph.py` | The `StateGraph` (init → think → call_model → execute_tools → finalize → suggestions) + `run_graph` entry point. Owns the agentic loop and the parity quirks. |
| `auth.py` | JWT re-verification via Supabase JWKS (defense in depth). `require_user` reads `x-tusk-jwt` + `x-tusk-user-id`; when `agent_trust_edge` is True (private network), verification is skipped. JWKS is cached 10 min. |
| `config.py` | `pydantic-settings` (`TUSK_*` env). `ALLOWED_MODELS` allowlist (kept in sync with `AI_MODELS` in `packages/shared/src/constants.ts`). |
| `checkpointer.py` | `PostgresSaver` for cross-run durability (resume after restart/crash/refresh). `MemorySaver` by default in tests/dev. |
| `llm.py` | `build_llm` (OpenRouter via `ChatOpenAI`) + `MockLLM` (deterministic, intent-matching, no API key). |
| `memory.py` | Conversation history windowing (keeps last N messages, compacts on token budget). |
| `context.py` | `ContextBuilder` — assembles the system prompt + tool schemas + history into LangChain messages. |
| `parser.py` | Parses LLM responses into prose + `ParsedToolCall`s (handles parse errors). |
| `formatter.py` | `ResponseFormatter` — formats the final text from assistant prose + execution results. |
| `executor.py` | Runs a single validated tool call with timeout, retry, progress reporting, telemetry, and best-effort rollback. `TOOL_TIMEOUT_MS=15000`, `MAX_RETRIES=2` (mirror `packages/shared/src/constants.ts`). |
| `retry.py` | `RetryManager` — exponential backoff. |
| `error_recovery.py` | `ErrorRecovery.classify` → retry-with-feedback / fail. |
| `permissions.py` | `DefaultPermissionManager` + `default_policy` (extensible for role-based access). |
| `validator.py` | Validates tool arguments against the tool's Pydantic arg schema before execution. |
| `prompts.py` | `build_system_prompt(tool_specs)` — the agent system prompt. |
| `suggestions.py` | `generate_suggestions` — best-effort LLM call producing 2-4 follow-up chips (`single`/`multi` mode). Never raises. |
| `sse_emitter.py` | `SSEEventEmitter` — the single serialization seam for the SSE contract. Transport-agnostic (constructed with a `send` callable). |
| `task_service.py` | `SupabaseTaskService` (production — service-role key, bypasses RLS, scopes by `userId`). |
| `stub_task_service.py` | In-memory `StubTaskService` for tests. |
| `schemas/domain.py` | Pydantic v2 domain models (Task, Message, ToolCall, …). |
| `schemas/events.py` | Pydantic v2 SSE event models (the wire contract). |
| `tools/` | 24 `ToolSpec`s + `base.py` (`ToolContext`, `build_tools`). |

## The edge function (`supabase/functions/agent-run`)

A thin Deno edge function. It:

1. Handles CORS preflight.
2. Extracts the JWT from the `Authorization` header.
3. Verifies the JWT via `supabase.auth.getUser(token)`.
4. Forwards the request body to `${AGENT_SERVICE_URL}/agent/run` with
   `x-tusk-user-id` and `x-tusk-jwt` headers, requesting `text/event-stream`.
5. Pipes the upstream SSE byte stream straight back, unbuffered.

Env vars (auto-available to Supabase functions): `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `AGENT_SERVICE_URL` (set via `supabase secrets set`).

## The SSE wire contract

Wire format: `data: <json>\n\n` (UTF-8). Every event is serialized with
`exclude_none=True` so optional fields are omitted when `None`. The contract is
owned by `agent.schemas.events` (Pydantic) and consumed unchanged by the React
frontend (`apps/web/src/store/agent-store.ts` `applyEvent` and
`apps/web/src/lib/agent-client.ts` `runAgentStream`).

| Event | When | Fields |
| ----- | ---- | ------ |
| `text` | Each assistant text delta | `delta` |
| `thinking` | Chain-of-thought reasoning step (before `call_model`) | `delta` |
| `paused` | Agent emitted tool calls, awaiting execution | `reason: "tool_calls"` |
| `tool` | Tool lifecycle progress | `toolName`, `status` (`validated`/`executing`/`success`/`failed`), `message?` |
| `resumed` | Agent continuing after tool execution | — |
| `done` | Terminal: no-tool-calls / all-failed / all-duplicate break (NOT maxTurns) | `content` |
| `error` | Terminal: unrecoverable error | `message` |
| `result` | Terminal: final summary (mirrors TS `AgentResult`) | `assistantText`, `toolCalls`, `executionResults`, `correlationId`, `turns`, `model`, `promptTokenCount?`, `completionTokenCount?`, `totalTokenCount?`, `estimatedCostUsd?` |
| `suggestions` | Follow-up chips after the final response (best-effort) | `mode` (`single`/`multi`), `items` |

## Tool catalogue (24 tools)

Declared once as `ToolSpec` objects in `apps/agent/agent/tools/` and
materialised into LangChain `StructuredTool`s per run via `build_tools(ctx)`
(`ToolContext` is per-run: user id, `TaskService`, correlation id, progress
callback). The catalogue is ordered to match the TS `allTools` registration
order from `packages/shared/src/ai/tools/index.ts`.

| Group | Tools |
| ----- | ----- |
| CRUD | `create_task`, `get_task`, `get_tasks`, `update_task`, `delete_task` |
| Lifecycle | `complete_task`, `uncomplete_task`, `archive_task`, `restore_task`, `duplicate_task` |
| Bulk | `bulk_create`, `bulk_complete`, `bulk_delete`, `bulk_archive`, `bulk_assign_labels`, `bulk_change_category`, `bulk_change_priority` |
| Analysis | `search_tasks`, `filter_tasks`, `sort_tasks`, `summarize_tasks`, `schedule_tasks`, `suggest_priorities`, `estimate_duration` |

The harness auto-generates the JSON schema for the LLM from the `ToolSpec`
arg schemas — no prompt changes are needed when adding a tool.

## Database schema (Supabase / Postgres)

See `packages/db/migrations/` for the full SQL.

| Table | Purpose |
| ----- | ------- |
| `profiles` | Optional app-level user profile (mirrors `auth.users`). |
| `categories` | User-scoped task categories (name + color). |
| `labels` | User-scoped tags (unique per user by name). |
| `tasks` | Core entity: title, description, notes, priority, status, due_date, category_id, order, timestamps. |
| `task_labels` | Join table (task ↔ label). |
| `conversations` | Chat sessions (title, pinned, timestamps). |
| `messages` | Conversation messages (role, content, tool_call_ids). |
| `tool_calls` | Observability: every tool execution with args, result, status, duration, retries. |
| `execution_logs` | Observability: per-turn telemetry (tokens, cost, latency). |
| `user_preferences` | Theme, default priority, AI model, streaming/notifications/shortcuts toggles. |
| `notifications` | In-app notification queue. |
| `activity_logs` | Audit trail. |

### Row Level Security

Every tenant-scoped table has RLS enabled with per-user policies
(`user_id = auth.uid()`). The web client uses the anon key + JWT (RLS enforced)
for all CRUD. The Python agent uses the service-role key (bypasses RLS) and
scopes queries by `userId` explicitly for agent tool calls. The service-role
key must never reach the browser.

### `user_id` defaults (migration 0003)

`user_id` columns default to `auth.uid()` so browser-side inserts (anon key +
JWT) automatically populate `user_id` without the client passing it
explicitly. The service-role key bypasses RLS and sets `user_id` manually; the
default is harmless in that case.

### Indexes

- `user_id` on all tenant tables
- Composite `(user_id, status)`, `(user_id, priority)`, `(user_id, due_date)` on tasks
- GIN full-text search index on `title || description || notes`
- `updated_at desc` / `created_at desc` for sort-heavy views

## Frontend architecture

### State management (5 Zustand stores)

| Store | Scope |
| ----- | ----- |
| `theme-store` | Light/dark/system theme + DOM class application. |
| `notification-store` | Ephemeral toast queue with auto-dismiss. |
| `settings-store` | Sidebar collapse, context panel, command palette open state. |
| `conversation-store` | Active conversation, task view, search, filters, sort, selection, inspected task. |
| `agent-store` | Chat messages, streaming text, thinking, tool-call cards, agent status, suggestion chips. |

Server cache is handled by **TanStack Query** (`use-tasks.ts`), separate from
UI state. Mutations use optimistic updates with rollback on error.

### Routing (React Router)

| Path | View |
| ---- | ---- |
| `/` | Redirects to `/tasks/today` |
| `/tasks/today` `/tasks/upcoming` `/tasks/all` `/tasks/completed` `/tasks/archived` | Task list (view-parameterised) |
| `/tasks/kanban` | Kanban board (grouped by status) |
| `/tasks/calendar` | Calendar view (grouped by due date) |
| `/chat` | Chat workspace (no active conversation) |
| `/chat/:conversationId` | Chat workspace with loaded history |
| `/analytics` | Productivity dashboard |
| `/activity` | Activity log |
| `/observability` | Tool-call + telemetry observability |
| `/settings` | Preferences |
| (unauthenticated) | `LoginPage` |

### Agent client (`apps/web/src/lib/agent-client.ts`)

`runAgentStream` consumes the SSE stream. In production it routes through the
Supabase edge function (`${env.supabaseUrl}/functions/v1/agent-run`). In local
dev, when `VITE_AGENT_URL` is set, it calls the Python agent directly
(bypassing the edge function) and sends `x-tusk-user-id` + `x-tusk-jwt` headers
derived from the Supabase session token. The `result` event is captured
separately; all other events are forwarded to the `onEvent` callback which
feeds `agent-store.applyEvent`.

### Keyboard shortcuts

| Keys | Action |
| ---- | ---- |
| `⌘/Ctrl + K` | Open command palette |
| `⌘/Ctrl + B` | Toggle sidebar |
| `Enter` | Send message |
| `Shift + Enter` | Newline in composer |
| `Esc` | Close panels / palette |

## Extension points

### New AI tools

1. Define a Pydantic arg schema + `ToolSpec` in `apps/agent/agent/tools/`.
2. Implement the tool handler (receives validated args + `ToolContext`).
3. Register it in `ALL_TOOL_SPECS` in `apps/agent/agent/tools/__init__.py`.
4. Bind tools to the LLM via `bind_tools` (already handled in `run_graph`).
5. Mirror the tool in `packages/shared/src/ai/tools/` to keep the TS reference
   harness at parity, and add a golden file if the behaviour introduces a new
   break condition.

### Alternative LLM providers

Implement the LangChain `BaseChatModel` interface (or use a LangChain-provided
adapter). `run_graph` calls only `invoke` / `astream` / `bind_tools`; the
`MockLLM` is the reference for a non-OpenAI implementation. Update
`ALLOWED_MODELS` in `config.py` and `AI_MODELS` in `constants.ts` together.

### Agent plugins / policies

`DefaultPermissionManager` + `default_policy` in `permissions.py` are
extensible for role-based access. The TS harness also has a `PluginManager`
(`AgentPlugin`: `onTurnStart`, `onToolCall`, `onTurnEnd`, …) for audit logging,
rate limiting, custom telemetry sinks.

### Kanban / Calendar views

Already implemented (`KanbanView`, `CalendarView`). To add a new view:

1. Add the id to `ViewId` in `packages/shared/src/types/`.
2. Create the view component in `apps/web/src/features/tasks/`.
3. Add a route in `App.tsx` and a nav entry in `Sidebar.tsx`.

## Testing

| Layer | Runner | Files |
| ----- | ------ | ----- |
| TS schemas + types | Vitest | `packages/shared/src/schemas/domain.test.ts` |
| TS AI harness (tools, validator, planner, agent, formatter, registry) | Vitest | `packages/shared/src/ai/**/*.test.ts` |
| Web store | Vitest | `apps/web/src/store/agent-store.test.ts` |
| Python agent (graph, tools, auth, executor, memory, parser, …) | pytest | `apps/agent/tests/test_*.py` |
| Parity (Python vs TS golden SSE sequences) | pytest | `apps/agent/tests/parity/test_parity.py` + `golden/*.json` |
| E2E smoke | Playwright | `apps/web/e2e/` |

All Vitest tests run without external services (`MockLLMClient` +
`InMemoryTaskService`). All pytest tests run without external services
(`MockLLM` + `StubTaskService`). Playwright requires the dev server running.
