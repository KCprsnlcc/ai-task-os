# Task 5 Report: Delete apps/api and clean up workspace

## Status: DONE

## Summary

Deleted the entire `apps/api` package (the old Hono REST API server) and cleaned up all workspace references to it, now that the Supabase edge function (`supabase/functions/agent-run/`) replaces it.

## Changes made

### 1. Deleted `apps/api/` (git-tracked files)
Removed via `git rm -rf apps/api` — 14 files deleted:
- `apps/api/package.json`, `tsconfig.json`, `vitest.config.ts`
- `apps/api/src/server.ts`, `auth.ts`, `env.ts`, `supabase.ts`, `api.test.ts`
- `apps/api/src/routes/{agent,conversations,meta,notifications,tasks}.ts`
- `apps/api/src/services/{factory,supabase-task-service}.ts`

Gitignored build artifacts (`.turbo/`, `dist/`, `node_modules/`, `.env`, `tsconfig.tsbuildinfo`) were also removed from disk. An empty `apps/api/` directory briefly remained because a process held a file handle on it; it is empty and untracked by git, so it has no effect on the repository.

### 2. `turbo.json`
- Removed `"API_PORT"` and `"VITE_API_URL"` from the `globalEnv` array (now 7 entries, matching the brief verbatim).
- Added a `build:edge` task to the `tasks` object:
  ```json
  "build:edge": {
    "dependsOn": ["^build"],
    "outputs": ["../../supabase/functions/agent-run/edge-bundle.js"],
    "cache": false
  }
  ```

### 3. Root `package.json`
- Added `"build:edge": "pnpm --filter @tusk/shared build:edge"` to `scripts` (placed after `build`).
- No `@tusk/api` script references were present, so none needed removal.

### 4. `AGENTS.md`
- Removed the `### apps/api` per-workspace section (Hono dev server commands).
- Removed `pnpm test:e2e` from the common commands block (it required the API server running).
- Added `pnpm --filter @tusk/shared build:edge` to the `packages/shared` section.
- Updated the Environment section: removed `apps/api` from the `.env` copy instruction and relabeled the Supabase service-role keys as belonging to the edge function (was "api").
- Updated the verification checklist: replaced the `pnpm test:e2e` line with `pnpm build:edge` producing the edge bundle.
- Package names were already `@tusk/*` (not `@ai-task-os/*`), so no rename was needed there.

### 5. Reinstall & verify
- `pnpm install` regenerated `pnpm-lock.yaml`; no `apps/api` importer remains. (Note: `hono` still appears in the lockfile as a direct dependency of `@tusk/web` — that is Task 4's domain and was not touched.)
- `pnpm typecheck` — 4/4 tasks successful (`@tusk/shared`, `@tusk/db`, `@tusk/web`).
- `pnpm test` — 4/4 tasks successful; `@tusk/shared` 21 tests pass; `@tusk/web` no test files (exits 0).

## Commit

- `5fc83c3` — `chore: delete apps/api, replaced by Supabase edge function`
  - 29 files changed, 725 insertions(+), 1886 deletions(-)
  - (Also committed the previously-untracked `.superpowers/sdd/edge-function-agent/` brief/report files via `git add -A`.)

## Verification results

| Check | Result |
| --- | --- |
| `pnpm install` succeeds | PASS |
| `pnpm typecheck` passes (zero `any`) | PASS (4/4 tasks) |
| `pnpm test` passes | PASS (21 shared tests, 4/4 tasks) |
| `apps/api` removed from git | PASS |
| `apps/api` removed from lockfile | PASS |
| `turbo.json` globalEnv cleaned | PASS |
| `build:edge` task added to turbo + root scripts | PASS |
| `AGENTS.md` updated | PASS |
| `apps/` still contains `apps/web/` | PASS |

## Concerns

1. **Empty `apps/api` directory on disk:** After deleting all contents, an empty `apps/api/` folder remained because a process (likely the editor or a file watcher) held a handle on it. It is empty, untracked, and has no effect on git or builds. It can be removed manually once the handle is released (e.g., restart the editor).
2. **`hono` still in lockfile:** `hono@4.12.32` remains as a direct dependency of `@tusk/web` (not `@tusk/api`). This is outside Task 5's scope (do not touch `apps/web/`), so it was left as-is. If `@tusk/web` no longer needs `hono`, that cleanup belongs to a future task.
3. **`.env.example` and `ARCHITECTURE.md` still reference `apps/api`:** These files contain stale references to `apps/api` / `API_PORT` / `VITE_API_URL`, but they were outside the allowed-touch list (`apps/api`, `turbo.json`, root `package.json`, `AGENTS.md`), so they were not modified. A follow-up docs cleanup pass may be warranted.
