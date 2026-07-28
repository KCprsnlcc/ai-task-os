# Architecture

AI Task OS is an AI-native task manager where a Large Language Model operates
the application through a structured **Agent Harness**. This document describes
the system's modules, data flow, design decisions, and extension points.

## High-level data flow

```
Browser (React)
  │
  │  SSE (text/event-stream)
  ▼
Hono API  ──┐
  │         │  instantiates
  │         ▼
  │      Agent (packages/shared/ai)
  │         │
  │         ├── LLMClient ──► OpenRouter (GPT-4o-mini)  [or MockLLMClient]
  │         ├── ToolRegistry (12 tools)
  │         ├── Validator (Zod)
  │         ├── Executor ──► TaskService
  │         ├── Planner / Memory / Context
  │         ├── StreamingManager
  │         ├── ErrorRecovery (retry + rollback)
  │         ├── PermissionManager
  │         ├── Telemetry / ExecutionLogger
  │         └── PluginManager
  │
  ▼
Supabase (Postgres + RLS)
```

The browser never sees the OpenRouter API key. It sends a user message to
`POST /api/agent/run` and consumes the SSE event stream. The server runs the
harness, executes tools against the `TaskService`, and streams back text
deltas, tool-call cards, and a final structured result.

## Monorepo layout

```
ai-task-os/
├── apps/
│   ├── api/                 # Hono backend
│   │   └── src/
│   │       ├── server.ts            # App assembly + bootstrap
│   │       ├── env.ts               # Validated env config
│   │       ├── supabase.ts          # Admin + auth clients
│   │       ├── auth.ts              # JWT verification middleware
│   │       ├── routes/              # tasks, conversations, agent, meta
│   │       └── services/
│   │           ├── supabase-task-service.ts   # Supabase-backed TaskService
│   │           └── factory.ts                 # Supabase or in-memory
│   └── web/                 # React 19 frontend
│       └── src/
│           ├── App.tsx              # Shell + routing
│           ├── main.tsx             # Entry
│           ├── components/
│           │   ├── ui/              # shadcn-style primitives (Radix + Tailwind)
│           │   └── layout/          # Sidebar, CommandPalette, Toaster, ExecIndicator
│           ├── features/
│           │   ├── tasks/           # TaskView, TaskList, TaskItem, Toolbar, Inspector
│           │   ├── chat/            # ChatPanel, MessageItem, ToolCallCard, Composer
│           │   ├── analytics/       # AnalyticsView
│           │   └── settings/        # SettingsView
│           ├── hooks/               # use-tasks, use-agent, use-keyboard, query-provider
│           ├── store/               # 6 Zustand stores (theme, notifications, settings,
│           │                        #   conversation, agent, execution)
│           └── lib/                 # api, agent-client, env, utils
├── packages/
│   ├── shared/              # Framework-agnostic core
│   │   └── src/
│   │       ├── schemas/     # Zod schemas (domain + tool args + JSON schema)
│   │       ├── types/       # TS domain types
│   │       ├── constants/   # Priorities, statuses, views, models
│   │       ├── ai/          # The Agent Harness (19 modules)
│   │       └── testing/     # InMemoryTaskService
│   └── db/                  # Supabase SQL migrations
│       └── migrations/
│           ├── 0001_initial_schema.sql
│           └── 0002_rls.sql
```

## The Agent Harness (`packages/shared/ai`)

The harness is the heart of the system. It is **fully decoupled from React** —
it has no DOM, no fetch, no framework imports. It can run in Node (the API) or
in any other JS runtime.

### Modules

| Module | Responsibility |
| ------ | -------------- |
| `LLMClient` (interface) | Provider-agnostic chat-completions + streaming adapter. |
| `OpenRouterClient` | Concrete client for OpenRouter's OpenAI-compatible API. |
| `MockLLMClient` | Deterministic mock for **unit tests only** — parses natural language into tool calls without an API key. Never used at runtime. |
| `ToolRegistry` | Registers 12 tools, exposes JSON schemas for the LLM, looks up handlers by name. |
| `tools/*` | 12 tools: `create_task`, `get_tasks`, `update_task`, `delete_task`, `complete_task`, `archive_task`, `search_tasks`, `bulk_complete`, `bulk_delete`, `bulk_archive`, `get_analytics`, `get_task`. |
| `Validator` | Validates tool arguments against Zod schemas before execution. |
| `Executor` | Executes validated tool calls against `TaskService`, records results, handles rollback. |
| `Planner` | Optional multi-step DAG executor for explicit plans (topological order, dependency threading). The Dispatcher's default path is the agentic loop (model emits tool calls turn by turn); the Planner is used when a caller supplies a structured plan instead. |
| `Memory` | Conversation history windowing (keeps last N messages). |
| `ContextBuilder` | Assembles the system prompt + tool schemas + history for the LLM. |
| `StreamingManager` | Parses SSE chunks from the LLM, emits `text` / `tool` / `done` events. |
| `ErrorRecovery` | Retry policy (exponential backoff) + rollback for failed tool calls. |
| `Telemetry` | Collects latency, token counts, cost estimates per turn. |
| `ExecutionLogger` | Pluggable logger interface (console impl + Supabase persistence via TaskService). |
| `PermissionManager` | Per-tool permission checks (extensible for role-based access). |
| `Parser` / `Formatter` | Parse LLM responses, format tool results for display. |
| `Dispatcher` | Orchestrates a single turn: plan → validate → execute → stream → log. |
| `Agent` (facade) | The public API: `agent.run(userId, conversationId, message, service, onEvent?)`. |
| `PluginManager` | `AgentPlugin` interface for extending the harness (audit logging, custom tools, rate limiting). |

### Agent turn flow

```
agent.run(userId, conversationId, message, service, onEvent?)
  │
  1. Memory.load(conversationId) → history
  2. ContextBuilder.build(history, tools, systemPrompt) → messages[]
  3. LLMClient.chat(messages, { tools, stream: true })
  4. StreamingManager parses chunks:
       - text delta  → onEvent({ type: 'text', delta })
       - tool_call   → onEvent({ type: 'paused', reason: 'tool_calls' })
  5. For each tool_call:
       a. Validator.validate(toolName, args) → { ok, data } | { ok: false, errors }
       b. PermissionManager.check(toolName, userId)
       c. Executor.execute(toolName, data, service) → result
       d. onEvent({ type: 'tool', toolName, status, message })
       e. Telemetry.record({ tool, latency, ... })
       f. ExecutionLogger.log({ ... })
  6. If tools were called → feed results back to LLM → repeat (up to maxTurns)
  7. onEvent({ type: 'done', content, toolCalls, ... })
  8. Return structured AgentResult
```

### Dependency injection

The harness depends on two injectable interfaces:

- **`TaskService`** — all data operations. Implementations:
  - `SupabaseTaskService` (production, API server)
  - `HttpTaskService` (web app, if running the harness client-side)
  - `InMemoryTaskService` (**unit tests only** — never at runtime)
- **`LLMClient`** — the language model. Implementations:
  - `OpenRouterClient` (production)
  - `MockLLMClient` (**unit tests only** — never at runtime)

This seam makes every module independently testable. The 21 unit tests in
`packages/shared` run with zero external dependencies.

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
(`user_id = auth.uid()`). The web client uses the anon key + JWT (RLS enforced);
the API server uses the service-role key (bypasses RLS) and scopes queries by
`userId` explicitly. The service-role key must never reach the browser.

### Indexes

- `user_id` on all tenant tables
- Composite `(user_id, status)`, `(user_id, priority)`, `(user_id, due_date)` on tasks
- GIN full-text search index on `title || description || notes`
- `updated_at desc` / `created_at desc` for sort-heavy views

## Frontend architecture

### State management (6 Zustand stores)

| Store | Scope |
| ----- | ----- |
| `theme-store` | Light/dark/system theme + DOM class application. |
| `notification-store` | Ephemeral toast queue with auto-dismiss. |
| `settings-store` | Sidebar collapse, context panel, command palette open state. |
| `conversation-store` | Active conversation, task view, search, filters, sort, selection, inspected task. |
| `agent-store` | Chat messages, streaming text, tool-call cards, agent status. |
| `execution-store` | Floating execution indicator entries. |

Server cache is handled by **TanStack Query** (`use-tasks.ts`), separate from
UI state. Mutations use optimistic updates with rollback on error.

### Routing (React Router)

| Path | View |
| ---- | ---- |
| `/` | Redirects to `/tasks/today` |
| `/tasks/:view` | Task list (today, upcoming, all, completed, archived) |
| `/chat` | Chat workspace (no active conversation) |
| `/chat/:conversationId` | Chat workspace with loaded history |
| `/analytics` | Productivity dashboard |
| `/settings` | Preferences |

### Keyboard shortcuts

| Keys | Action |
| ---- | ------ |
| `⌘/Ctrl + K` | Open command palette |
| `⌘/Ctrl + B` | Toggle sidebar |
| `Enter` | Send message |
| `Shift + Enter` | Newline in composer |
| `Esc` | Close panels / palette |

## Extension points

### Kanban / Calendar views

The task view system is parameterised by `view` in the conversation store. To
add Kanban:

1. Add `'kanban'` to `ViewId` in `packages/shared/src/types/`.
2. Create `apps/web/src/features/tasks/KanbanView.tsx` grouping tasks by status/column.
3. Add a route in `App.tsx` and a nav entry in `Sidebar.tsx`.

### New AI tools

1. Define a Zod schema for the tool's arguments in `packages/shared/src/ai/tools/`.
2. Implement the tool handler (receives validated args + `TaskService`).
3. Register it in `ToolRegistry`.
4. The harness auto-generates the JSON schema for the LLM — no prompt changes needed.

### Agent plugins

Implement `AgentPlugin` (`onTurnStart`, `onToolCall`, `onTurnEnd`, etc.) and
register via `agent.registerPlugin()`. Use cases: audit logging, rate limiting,
custom telemetry sinks, tool-level permission policies.

### Alternative LLM providers

Implement `LLMClient` (`chat`, `chatStream`). The harness calls only this
interface — no OpenRouter-specific code in the orchestration path.

## Testing

| Layer | Runner | Files |
| ----- | ------ | ----- |
| Schemas + types | Vitest | `packages/shared/src/schemas/domain.test.ts` |
| AI harness (tools, validator, planner, agent) | Vitest | `packages/shared/src/ai/**/*.test.ts` (5 files, 21 tests) |
| API integration | Vitest | `apps/api/src/api.test.ts` (14 tests) |
| E2E smoke | Playwright | `apps/web/e2e/smoke.spec.ts` (5 tests) |

All Vitest tests run without external services (MockLLMClient + InMemoryTaskService).
Playwright requires the dev server running.
