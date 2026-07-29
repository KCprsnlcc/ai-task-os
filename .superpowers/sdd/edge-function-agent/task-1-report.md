# Task 1 Report: Move SupabaseTaskService to @tusk/shared

## Status
DONE_WITH_CONCERNS

## Commit
- `54da67ba2ce5bd1b3aeed409a66812e22c8c5947` — `refactor: move SupabaseTaskService to @tusk/shared`

## Test summary
`pnpm --filter @tusk/shared build` + `typecheck` PASS (zero errors); `pnpm --filter @tusk/shared test` PASS (21/21).

## Changes made
1. **Created `packages/shared/src/services/supabase-task-service.ts`** — verbatim copy of `apps/api/src/services/supabase-task-service.ts` (all methods, row mappers, `computeStreak` helper) with imports rewritten to package-relative paths.
2. **Created `packages/shared/src/services/index.ts`** — barrel: `export * from './supabase-task-service';`
3. **Modified `packages/shared/src/index.ts`** — appended `export * from './services';` after the existing exports.
4. **Modified `packages/shared/package.json`** — added `"@supabase/supabase-js": "^2.46.2"` to `devDependencies` (type-only import).
5. **Ran `pnpm install`** — lockfile updated (`pnpm-lock.yaml` committed alongside).
6. **`apps/api/src/services/supabase-task-service.ts` left untouched** as required.

## Verification
- `pnpm --filter @tusk/shared build` → PASS (tsc emits `dist/`, including `dist/services/`).
- `pnpm --filter @tusk/shared typecheck` → PASS, zero errors.
- `pnpm --filter @tusk/shared test` → 5 files, 21 tests, all passing.

## Concerns / Deviations from brief

### 1. Import path for `TaskService` / `TaskQuery` differs from the brief
The brief specified:
```typescript
import type { TaskService, TaskQuery } from '../types';
```
and stated: *"The `TaskService` and `TaskQuery` types are exported from `../types` (which re-exports from `../schemas/domain`)."*

**This is factually incorrect.** `TaskService` and `TaskQuery` are **not** in `../schemas/domain` — they are interfaces defined in `packages/shared/src/ai/types.ts`. The `packages/shared/src/types/index.ts` barrel only re-exports `../schemas/domain` and `../constants`; it does **not** re-export `../ai/types`, so importing `TaskService`/`TaskQuery` from `../types` would fail typecheck with "no exported member" errors.

**Resolution:** I imported them from `../ai/types`, matching the existing precedent in `packages/shared/src/testing/in-memory-task-service.ts` (line 13: `import type { TaskService, TaskQuery } from '../ai/types';`):
```typescript
import type { TaskService, TaskQuery } from '../ai/types';
import type { Task, TaskCreateInput, ... } from '../schemas/domain';
import type { SupabaseClient } from '@supabase/supabase-js';
```
The domain types (Task, TaskCreateInput, etc.) are correctly imported from `../schemas/domain` as the brief specified. This compiles cleanly. If the brief's `../types` path is desired verbatim, `packages/shared/src/types/index.ts` would need `export * from '../ai/types';` added — but that was not in the brief's steps and could introduce an `ai/*` → `types` → `ai/*` re-export surface, so I avoided it.

### 2. `pnpm-lock.yaml` was committed (not listed in brief's `git add`)
The brief's `git add` line did not include `pnpm-lock.yaml`, but adding a new devDependency necessarily updates the lockfile. I committed it so the install is reproducible. `packages/shared/tsconfig.json` was staged as the brief requested but had no changes (no-op, as expected).

### 3. No circular-import issue observed
`services/supabase-task-service.ts` imports from `../ai/types` (type-only) and `../schemas/domain` (type-only). The main barrel `index.ts` now exports `./services` after `./ai`, and `ai/index.ts` already exports `./types`. Build + typecheck pass, confirming no runtime/circular hazard with type-only imports.
