# Task 2 Report: Create the esbuild bundle script

## Status: DONE_WITH_CONCERNS

## Commit
- Hash (full): `6d46aa21945057f639ca7183863b557c4ad3eb7c`
- Hash (short): `6d46aa2`
- Message: `build: add esbuild bundle script for edge function`

## Test summary
`pnpm --filter @tusk/shared build:edge` produces `supabase/functions/agent-run/edge-bundle.js` (258.4kb); typecheck passes; 21/21 unit tests pass.

## Changes made

### Files created
- **`packages/shared/scripts/bundle-edge.mts`** — esbuild bundler script. Bundles `packages/shared/src/index.ts` into a single ESM file at `supabase/functions/agent-run/edge-bundle.js` (repo root). `zod` and `zod-to-json-schema` are inlined; `@supabase/supabase-js` is marked external (resolved by Deno import map at runtime via esm.sh).

### Files modified
- **`packages/shared/package.json`**
  - Added `"build:edge": "tsx scripts/bundle-edge.mts"` to `scripts`.
  - Added `"esbuild": "^0.24.0"` to `devDependencies`.
  - Added `"tsx": "^4.23.1"` to `devDependencies` (see Concerns).
- **`.gitignore`** — Added `supabase/functions/agent-run/edge-bundle.js` under the "Build outputs" section with comment `# Edge function bundle (generated)`.
- **`pnpm-lock.yaml`** — Updated by `pnpm install`.

### Generated (not committed, gitignored)
- `supabase/functions/agent-run/edge-bundle.js` — 258.4kb ESM bundle. Verified gitignored via `git check-ignore`.

## Verification
- `pnpm install` — succeeded.
- `pnpm --filter @tusk/shared build:edge` — succeeded, produced 258.4kb bundle at correct repo-root path.
- `pnpm --filter @tusk/shared typecheck` — passed (zero errors).
- `pnpm --filter @tusk/shared test` — 21/21 tests passed (5 files).
- `git check-ignore supabase/functions/agent-run/edge-bundle.js` — confirmed ignored.
- Bundle content verified: `SupabaseTaskService` is inlined; `@supabase/supabase-js` is a type-only import in source so esbuild strips it (no runtime import in bundle), consistent with the external marking.

## Concerns (deviations from the brief)

### Concern 1: `dirname` import bug in the brief
The brief's script imported `dirname` from `node:fs/promises`, but `dirname` is exported from `node:path`, not `node:fs/promises`. Running the brief's script verbatim produced:
```
SyntaxError: The requested module 'node:fs/promises' does not provide an export named 'dirname'
```
**Fix applied:** Changed the imports to:
```typescript
import { mkdir } from 'node:fs/promises';
import path, { dirname } from 'node:path';
```

### Concern 2: Output path depth incorrect in the brief
The brief used `path.resolve(__dirname, '../../supabase/functions/agent-run')` and stated this is "two levels up from `packages/shared/scripts/`" to reach the repo root. This is incorrect: `packages/shared/scripts/` is 3 levels below the repo root (`packages` → `shared` → `scripts`). `../../` only reaches `packages/`, so the bundle was initially written to `packages/supabase/functions/agent-run/edge-bundle.js` (wrong location).

**Fix applied:** Changed to `../../../supabase/functions/agent-run` so the bundle lands at the repo-root path specified in the global constraints: `supabase/functions/agent-run/edge-bundle.js`.

### Concern 3: `tsx` was NOT already a devDependency of `@tusk/shared`
The brief and global constraints state "tsx is already a devDependency — don't add it again." However, `tsx` was only present in `apps/api`'s devDependencies, not in `packages/shared`. Running `pnpm --filter @tusk/shared build:edge` failed with `'tsx' is not recognized as an internal or external command` because pnpm's strict node_modules does not hoist `apps/api`'s `tsx` into `packages/shared/.bin`.

**Fix applied:** Added `"tsx": "^4.23.1"` (same version as `apps/api`) to `packages/shared` devDependencies. This was necessary to make the `build:edge` script runnable. The parent agent / task owner should be aware that this deviates from the stated constraint — the constraint's premise (that tsx was already present) was factually incorrect for `packages/shared`.

## Files NOT touched (per constraints)
- No files in `apps/web/` were modified.
- The generated bundle was not committed (gitignored).
