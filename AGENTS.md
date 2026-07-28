# AGENTS.md — Build & verification commands for AI agents

## Toolchain

- Node.js >= 20 (developed on Node 24)
- pnpm 11.x (enabled via corepack or `npm i -g pnpm`)
- Windows / macOS / Linux supported

## Python agent service (`apps/agent`)

- Python >= 3.11, `uv` for env/dep management.
- `cd apps/agent && uv sync --extra dev` to install.
- `make agent-dev` — uvicorn dev server (port 8000).
- `make agent-test` — pytest.
- `make agent-lint` / `make agent-typecheck` — ruff + mypy --strict.

## Common commands (run from repo root)

```bash
pnpm install          # install all workspace deps
pnpm build            # build all workspaces (turbo, cached)
pnpm typecheck        # tsc --noEmit across workspaces (strict, no implicit any)
pnpm lint             # eslint across workspaces
pnpm test             # vitest unit tests (uses MockLLMClient + in-memory TaskService)
pnpm test:e2e         # playwright e2e (requires web + api running, or run by turbo)
pnpm format           # prettier write
pnpm format:check     # prettier check
```

## Per-workspace commands

### packages/shared

```bash
pnpm --filter @ai-task-os/shared build
pnpm --filter @ai-task-os/shared test
pnpm --filter @ai-task-os/shared typecheck
```

### apps/api

```bash
pnpm --filter @ai-task-os/api dev        # Hono dev server (port 8787)
pnpm --filter @ai-task-os/api build
pnpm --filter @ai-task-os/api test
```

### apps/web

```bash
pnpm --filter @ai-task-ost/web dev        # Vite dev server (port 5173)
pnpm --filter @ai-task-os/web build
pnpm --filter @ai-task-os/web typecheck
pnpm --filter @ai-task-os/web test:e2e   # Playwright
```

## Environment

- Copy `.env.example` to `.env` at root and into `apps/api` / `apps/web` as needed.
- `OPENROUTER_API_KEY` is **optional** — the harness falls back to `MockLLMClient`.
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` (api) and `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY` (web) are required for real data; the web app also
  ships an in-memory fallback store for offline development.

## Verification checklist before declaring done

- [ ] `pnpm install` succeeds
- [ ] `pnpm typecheck` passes (zero `any`)
- [ ] `pnpm lint` passes
- [ ] `pnpm test` passes (harness + tools + schemas)
- [ ] `pnpm build` succeeds for all workspaces
- [ ] `pnpm test:e2e` passes (chat → tool call → UI refresh) when servers are up

## Conventions

- Strict TypeScript, `noImplicitAny`, `noUncheckedIndexedAccess`.
- Feature-first folders; business logic isolated from UI.
- AI logic in `packages/shared/ai` — never imports React or DOM.
- Tools never touch React state / Zustand / localStorage / DOM / SQL directly.
- Every harness module has a single responsibility and architecture comment.
- Prefer composition + dependency injection over inheritance.
- Document major modules with leading architecture comments.
