# Task 3 Report: Create the edge function

## Status
DONE

## Summary
Created the Deno edge function entry point (`index.ts`) and the Deno import map (`deno.json`) in `supabase/functions/agent-run/`, importing `@supabase/supabase-js` from esm.sh via the import map and the agent harness (`Agent`, `OpenRouterClient`, `SupabaseTaskService`, `NoopExecutionLogger`) from the gitignored `edge-bundle.js` bundle produced by Task 2.

## Files created
- `supabase/functions/agent-run/deno.json` — Deno import map mapping `@supabase/supabase-js` to `https://esm.sh/@supabase/supabase-js@2.46.2`.
- `supabase/functions/agent-run/index.ts` — Deno edge function entry point. Uses `Deno.env.get()` for env vars, verifies the JWT via `authClient.auth.getUser(token)`, creates an admin Supabase client with the service-role key, instantiates the agent harness from the bundle, loads conversation history, and streams SSE events back to the client.

## Verification
- `pnpm --filter @tusk/shared build:edge` succeeded — regenerated `edge-bundle.js` (258.4kb).
- Confirmed `edge-bundle.js` is gitignored (`git check-ignore` returned the path, exit 0).
- Confirmed all four imported symbols (`Agent`, `OpenRouterClient`, `SupabaseTaskService`, `NoopExecutionLogger`) are exported from the bundle's `export { ... }` block.
- Only the two new files were committed; pre-existing staged changes from other tasks were unstaged first so they would not be included.
- No tsconfig was modified (the Deno file is not part of the TypeScript workspace).
- No files outside `supabase/functions/agent-run/` were touched.

## Commit
- `238c10eb46309d0f562f460abcdf8011b2cfe90a` — feat: add agent-run Supabase edge function (2 files changed, 129 insertions)

## Test summary
No tests run for this task (Deno edge function is not part of the vitest workspace); bundle build verified successfully.

## Concerns
None.
