# Tusk

An AI-native task management platform where a Large Language Model operates the
application through a secure, modular **Agent Harness**. Instead of suggesting
actions, the AI selects tools, validates parameters, performs CRUD operations,
updates application state, and confirms completed work — autonomously.

> **Status:** Vertical-slice MVP. The core architecture, the LangGraph agent
> service, the Supabase edge-function streaming proxy, task CRUD, chat UI,
> analytics, Kanban, Calendar, observability, and bulk operations are fully
> implemented. The TS harness in `packages/shared/ai` is retained as the
> reference implementation and is kept at byte-level SSE parity with the Python
> agent via golden-file parity tests.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo (TS/JS) + `uv` workspace (Python)
- **Frontend:** React 19, Vite, TypeScript, TailwindCSS, shadcn/ui, Radix UI,
  Zustand (5 stores), TanStack Query, React Hook Form, React Router, Framer
  Motion, Lucide, react-markdown
- **Agent service:** Python 3.11, FastAPI, LangGraph, LangChain, sse-starlette,
  Pydantic v2, pydantic-settings, PyJWT, httpx, supabase-py
- **Edge function:** Deno + `@supabase/supabase-js` (thin JWT-verifying SSE proxy)
- **Database / Auth:** Supabase (Postgres + RLS + JWT auth)
- **AI:** OpenRouter (GPT-4o-mini default; GPT-5 mini, Claude 3.7 Sonnet allowlisted)
  via a provider-agnostic `LLMClient` adapter with a deterministic `MockLLM` for
  tests (no API key required)
- **Testing:** Vitest (TS unit) + pytest (Python unit + parity) + Playwright (e2e)

## Architecture in one diagram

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
goes directly to Supabase via the anon key + user JWT (RLS enforces per-user
isolation). AI agent requests go to the edge function, which verifies the JWT
and proxies the SSE stream to the Python agent; the agent re-verifies the JWT
via Supabase's JWKS (defense in depth) and runs the LangGraph harness with the
service-role key, streaming text deltas, thinking steps, tool-call cards, a
final structured result, and follow-up suggestion chips back via SSE.

## Quick start

```bash
# 1. Install dependencies
pnpm install
cd apps/agent && uv sync --extra dev && cd ../..

# 2. Copy env files (see .env.example for required values)
cp .env.example .env
cp apps/agent/.env.example apps/agent/.env
cp .env.example apps/web/.env.local   # web needs VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY

# 3. Apply the Supabase schema (see packages/db/README.md):
#    run packages/db/migrations/0001_initial_schema.sql,
#        packages/db/migrations/0002_rls.sql,
#        packages/db/migrations/0003_user_id_defaults.sql
#    in order against your Supabase project.

# 4. Run everything in dev mode
pnpm dev                       # web (Vite :5173)
make -C apps/agent agent-dev   # Python agent (uvicorn :8000) — separate shell
```

> `pnpm dev` runs the `dev` task across all TS workspaces (currently just
> `apps/web`). The Python agent is started separately with
> `make -C apps/agent agent-dev` (or `uv run uvicorn agent.main:app --reload --port 8000`).

For local development the web app can call the Python agent **directly** by
setting `VITE_AGENT_URL=http://localhost:8000` in `apps/web/.env.local`,
bypassing the edge function. In production `VITE_AGENT_URL` must be unset so
requests route through the Supabase edge function.

## Scripts

| Script                | Description                                            |
| --------------------- | ------------------------------------------------------ |
| `pnpm dev`            | Start the web (Vite) dev server                        |
| `pnpm build`          | Build all TS workspaces (Turborepo, cached)            |
| `pnpm build:edge`     | Bundle `@tusk/shared` into the edge function bundle    |
| `pnpm typecheck`      | TypeScript typecheck (zero implicit any)              |
| `pnpm lint`           | Lint all TS workspaces (ESLint)                        |
| `pnpm test`           | Run Vitest unit tests                                  |
| `pnpm test:e2e`       | Run Playwright e2e tests (requires dev server)         |
| `pnpm format`         | Format the TS codebase with Prettier                  |
| `pnpm agent:test`     | Run the Python agent pytest suite                      |
| `pnpm agent:lint`     | Ruff check + format check on the Python agent          |
| `pnpm agent:typecheck`| mypy --strict on the Python agent                      |
| `make -C apps/agent agent-dev` | Start the Python agent (uvicorn :8000)       |

## Workspace layout

```
tusk/
├── apps/
│   ├── agent/                  # Python LangGraph agent service (FastAPI + SSE)
│   │   ├── agent/              # graph, tools, schemas, auth, sse_emitter, ...
│   │   ├── tests/              # pytest unit + parity/golden tests
│   │   ├── Dockerfile          # multi-stage production image (port 8000)
│   │   └── pyproject.toml     # uv-managed deps
│   └── web/                    # React 19 frontend (ChatGPT-style shell + task views)
│       └── src/
│           ├── features/       # tasks, chat, analytics, activity, observability, settings, auth
│           ├── store/          # 5 Zustand stores
│           ├── hooks/          # use-tasks, use-agent, use-observability, use-keyboard
│           └── lib/            # agent-client (SSE), supabase-client, env, utils
├── packages/
│   ├── shared/                 # Framework-agnostic core (TS)
│   │   └── src/
│   │       ├── schemas/        # Zod domain schemas
│   │       ├── ai/             # The reference TS Agent Harness (kept at parity)
│   │       ├── services/       # SupabaseTaskService (production)
│   │       ├── testing/        # InMemoryTaskService (tests only)
│   │       └── constants.ts    # priorities, models, token budgets, retry policy
│   └── db/                     # Supabase SQL migrations (0001 schema, 0002 RLS, 0003 defaults)
├── supabase/
│   └── functions/agent-run/    # Deno edge function (JWT verify + SSE proxy)
└── docs/                       # design specs + implementation plans
```

## Two harnesses, one contract

The codebase contains **two** implementations of the same agent loop:

- **`packages/shared/ai` (TypeScript)** — the original reference harness
  (`Dispatcher`, `ToolRegistry`, `StreamingManager`, …). It is
  framework-agnostic (no React/DOM/Node imports) and is exercised by the Vitest
  suite. It is **not** wired into the production request path; it is kept as the
  source of truth for the SSE wire contract.
- **`apps/agent` (Python / LangGraph)** — the production harness. A
  `StateGraph` mirrors the TS `Dispatcher.dispatch` loop 1:1 (init → think →
  call_model → execute_tools → finalize → suggestions).

The two are kept in lockstep by **parity tests**
(`apps/agent/tests/parity/test_parity.py`): golden SSE event sequences captured
from the TS harness are replayed through the Python `run_graph` and the event
**type** sequence, terminal `turns`, and (normalised) `assistantText` are
asserted to match. This is the core regression gate for any change to either
harness.

See **`ARCHITECTURE.md`** for the full graph topology, module responsibilities,
the SSE event contract, the tool catalogue, and extension points. See
**`AGENTS.md`** for build/test/lint commands.
