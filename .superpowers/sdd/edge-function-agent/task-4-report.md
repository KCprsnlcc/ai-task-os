# Task 4 Report: Update web app to call the edge function

## Status: DONE

## Commit
- `34d8ee34703584d34a4e9e17d8d20e6ab1fbc103` — "feat: point agent client to Supabase edge function"
- 6 files changed, 2 insertions(+), 233 deletions(-)

## Test summary
`pnpm --filter @tusk/shared build && pnpm --filter @tusk/web typecheck` — PASS (exit 0, zero errors)

## Changes made

### Step 1 — `apps/web/src/lib/agent-client.ts`
- Line 32: fetch URL changed from `${env.apiUrl}/agent/run` to `${env.supabaseUrl}/functions/v1/agent-run`.

### Step 2 — `apps/web/src/lib/env.ts`
- Removed the `apiUrl` line from the `env` object. `env` now exports only `supabaseUrl` and `supabaseAnonKey`.

### Step 3 — `apps/web/src/lib/api.ts`
- Deleted the entire file (was 221 lines of dead `HttpTaskService` / `api` / `ApiError` / `request` code).
- Verified via grep that the only remaining import of `@/lib/api` was the re-export in `use-tasks.ts` (removed in Step 4). No other references exist in `apps/web/src/`.

### Step 4 — `apps/web/src/hooks/use-tasks.ts`
- Removed the trailing two lines: the `// Re-export api for convenience (agent SSE client).` comment and `export { api } from '@/lib/api';`.

### Step 5 — env files
- `apps/web/.env.local`: removed `VITE_API_URL=http://localhost:8787/api` line. (File is gitignored — modified on disk, not staged.)
- `.env` (repo root): removed `VITE_API_URL=http://localhost:8787/api` line. (File is gitignored — modified on disk, not staged.)
- `.env.example` (repo root): removed the `# Used by the web app to reach the API.` comment and `VITE_API_URL=http://localhost:8787/api` line. (Committed.)

### Step 6 — `apps/web/vite.config.ts`
- Removed the `proxy` block from `server`. `server` now contains only `port: 5173`.

### Step 7 — Verification
- `pnpm --filter @tusk/shared build` — PASS
- `pnpm --filter @tusk/web typecheck` — PASS (zero errors)
- grep for `apiUrl`, `@/lib/api`, `from "./api"`, `from "../lib/api"` across `apps/web/src/` — no matches.

## Concerns
- None. The `.env` and `apps/web/.env.local` files are gitignored (confirmed by git's "paths are ignored" hint during `git add`), so the `VITE_API_URL` removal in those two files is only on-disk and will not appear in the commit diff. This matches the brief's explicit note that `apps/web/.env.local` is gitignored. The `.env.example` change (the canonical template) is committed.
- `API_PORT=8787` was intentionally left in `.env` / `.env.example` per the brief (Step 5 only asks to remove `VITE_API_URL` lines and associated comments). `apps/api/` is untouched per constraints.
