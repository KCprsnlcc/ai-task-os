# AI Task OS

An AI-native task management platform where a Large Language Model operates the
application through a secure, modular **Agent Harness**. Instead of suggesting
actions, the AI selects tools, validates parameters, performs CRUD operations,
updates application state, and confirms completed work — autonomously.

> **Status:** Vertical-slice MVP. The core architecture, AI harness, tool
> registry, task CRUD, chat UI, analytics, and bulk operations are fully
> implemented. Kanban, Calendar, attachments, reminders, and voice input are
> documented extension points (see `ARCHITECTURE.md`).
>
> **Backend:** A real Supabase project (Postgres + RLS + JWT auth) and a real
> OpenRouter API key are **required** — there is no mock/offline fallback in
> production. `MockLLMClient` and `InMemoryTaskService` exist only as test
> fixtures (Vitest unit tests) and are never used at runtime.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Frontend:** React 19, Vite, TypeScript, TailwindCSS, shadcn/ui, Radix UI,
  Zustand (7 stores), TanStack Query, React Hook Form, React Router, Framer
  Motion, Lucide
- **Backend:** Node.js + Hono, TypeScript, Zod
- **Database / Auth:** Supabase (Postgres + RLS + JWT auth)
- **AI:** OpenRouter (GPT-4o-mini) via a provider-agnostic `LLMClient` adapter
  with a deterministic `MockLLMClient` for dev/tests (no API key required)
- **Testing:** Vitest (unit) + Playwright (e2e)

## Quick start

```bash
# 1. Install dependencies
pnpm install

# 2. Copy env files (see .env.example for required values)
cp .env.example .env

# 3. Apply the Supabase schema (see packages/db/README.md)
#    Either via the Supabase MCP server or by running the SQL in
#    packages/db/migrations against your Supabase project.

# 4. Run everything in dev mode (web + api)
pnpm dev
```

The web app requires a configured Supabase project and the API requires an
`OPENROUTER_API_KEY`. Both are real internet services — there is no mock
fallback at runtime. (Unit tests use `MockLLMClient` + `InMemoryTaskService`.)

## Scripts

| Script              | Description                                  |
| ------------------- | -------------------------------------------- |
| `pnpm dev`          | Start web + api in dev mode                  |
| `pnpm build`        | Build all workspaces                         |
| `pnpm typecheck`    | TypeScript typecheck (zero implicit any)     |
| `pnpm lint`         | Lint all workspaces                          |
| `pnpm test`         | Run Vitest unit tests                        |
| `pnpm test:e2e`     | Run Playwright e2e tests                     |
| `pnpm format`       | Format the codebase with Prettier            |

## Workspace layout

```
ai-task-os/
├── apps/
│   ├── api/      # Hono backend (REST + OpenRouter streaming proxy + auth)
│   └── web/      # React 19 frontend (ChatGPT-style shell + task views)
├── packages/
│   ├── shared/   # Zod schemas, TS types, and the AI Agent Harness (framework-agnostic)
│   └── db/       # Supabase SQL migrations
└── docs in ARCHITECTURE.md and AGENTS.md
```

The AI harness lives in `packages/shared/ai` and is **fully decoupled from
React**. Tools operate against a `TaskService` interface; the web app injects an
HTTP-backed implementation, tests inject an in-memory one. This is the key
dependency-injection seam that makes every module independently testable.

See **`ARCHITECTURE.md`** for the full harness flow, module responsibilities,
plugin system, and extension points. See **`AGENTS.md`** for build/test/lint
commands.
