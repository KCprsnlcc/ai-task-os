# Task 5 Brief: Delete apps/api and clean up workspace

## Context
This is Task 5 of the edge function migration. Tasks 1-4 are complete: `SupabaseTaskService` moved to `@tusk/shared`, the esbuild bundle script works, the edge function is created, and the web app points to the edge function. Now we delete the entire `apps/api` package and clean up workspace references.

## Steps

### Step 1: Delete the apps/api directory

```bash
rm -rf apps/api
```

### Step 2: Clean up turbo.json

In `turbo.json`, remove `"VITE_API_URL"` and `"API_PORT"` from the `globalEnv` array. The array should become:
```json
"globalEnv": [
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY"
],
```

Also add a `build:edge` task to the `tasks` object:
```json
"build:edge": {
  "dependsOn": ["^build"],
  "outputs": ["../../supabase/functions/agent-run/edge-bundle.js"],
  "cache": false
}
```

### Step 3: Add build:edge to root package.json

In root `package.json`, add to `scripts`:
```json
"build:edge": "pnpm --filter @tusk/shared build:edge"
```

### Step 4: Reinstall dependencies

Run: `pnpm install`
Expected: Lockfile regenerates without `@tusk/api` dependencies (hono, @hono/node-server, dotenv).

### Step 5: Verify typecheck and tests pass

Run: `pnpm typecheck && pnpm test`
Expected: All pass. The `@tusk/api` typecheck and test tasks are gone. The `@tusk/shared` tests (21 tests) still pass. The `@tusk/web` typecheck passes.

### Step 6: Commit

```bash
git add -A
git commit -m "chore: delete apps/api, replaced by Supabase edge function"
```

## Important notes
- The `pnpm-workspace.yaml` has `packages: ["apps/*", "packages/*"]` — since `apps/api` is deleted, the glob still works for `apps/web`. No change needed to `pnpm-workspace.yaml`.
- The root `package.json` may have a reference to `@tusk/api` in some scripts — check and remove if present.
- After deleting `apps/api`, the `apps/` directory should still contain `apps/web/`.
- Do NOT touch `supabase/functions/agent-run/` — that's Task 3's work.
- Do NOT touch `packages/shared/` — that's Tasks 1 and 2's work.
- Do NOT touch `apps/web/` — that's Task 4's work.
- The `AGENTS.md` file references `@ai-task-os/api` and `apps/api` commands — update it to remove the `apps/api` section and fix the package names from `@ai-task-os/*` to `@tusk/*`. Also remove the `pnpm test:e2e` reference if it depends on the API server running.
