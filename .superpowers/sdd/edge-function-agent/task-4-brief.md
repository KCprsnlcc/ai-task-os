# Task 4 Brief: Update web app to call the edge function

## Context
This is Task 4 of the edge function migration. The AI agent is moving from a local Hono API server to a Supabase edge function. The web app's `agent-client.ts` needs to point to the edge function URL instead of the local API server. All references to the old API server URL (`VITE_API_URL`) need to be removed.

## Steps

### Step 1: Update agent-client.ts to call the edge function

In `apps/web/src/lib/agent-client.ts`, the import line stays the same:
```typescript
import { env, getAuthToken } from './env';
```

Then replace the fetch URL on line 32:
```typescript
  const res = await fetch(`${env.apiUrl}/agent/run`, {
```
with:
```typescript
  const res = await fetch(`${env.supabaseUrl}/functions/v1/agent-run`, {
```

### Step 2: Remove apiUrl from env.ts

In `apps/web/src/lib/env.ts`, remove the `apiUrl` line. The file should become:
```typescript
/**
 * Client-side environment. Vite exposes env vars prefixed with VITE_.
 * All vars are required — the app does not run without a real Supabase project.
 */

export const env = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
} as const;

/**
 * Get the current Supabase access token for API requests. Reads from the
 * Supabase browser client's session (managed by supabase-js).
 */
export async function getAuthToken(): Promise<string | null> {
  const { supabase } = await import('./supabase-client');
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
```

### Step 3: Delete dead code in api.ts

The file `apps/web/src/lib/api.ts` contains `HttpTaskService`, `api` object, `ApiError` class, and `request` function. These are all dead code now — CRUD goes through the browser-side `SupabaseTaskService` (`supabase-task-service.ts`), and the agent goes through the edge function.

First, search for any remaining imports of `@/lib/api` across the codebase. If the only reference is the re-export in `use-tasks.ts` (which we remove in Step 4), then delete the entire `apps/web/src/lib/api.ts` file.

### Step 4: Remove api re-export from use-tasks.ts

In `apps/web/src/hooks/use-tasks.ts`, remove the last two lines:
```typescript
// Re-export api for convenience (agent SSE client).
export { api } from '@/lib/api';
```

### Step 5: Remove VITE_API_URL from env files

In `apps/web/.env.local`, remove the line:
```
VITE_API_URL=http://localhost:8787/api
```

In `.env` (repo root), remove the line:
```
VITE_API_URL=http://localhost:8787/api
```

In `.env.example` (repo root), remove the line:
```
VITE_API_URL=http://localhost:8787/api
```
And any comment referencing it.

### Step 6: Remove Vite proxy config

In `apps/web/vite.config.ts`, remove the `proxy` block from `server`. The `server` config should become:
```typescript
  server: {
    port: 5173,
  },
```

### Step 7: Verify typecheck passes

Run: `pnpm --filter @tusk/shared build && pnpm --filter @tusk/web typecheck`
Expected: PASS with zero errors. If anything still references `env.apiUrl` or `api` from `@/lib/api`, fix those references.

### Step 8: Commit

```bash
git add apps/web/src/lib/agent-client.ts apps/web/src/lib/env.ts apps/web/src/lib/api.ts apps/web/src/hooks/use-tasks.ts apps/web/.env.local apps/web/vite.config.ts .env .env.example
git commit -m "feat: point agent client to Supabase edge function"
```

## Important notes
- The edge function URL is derived from `VITE_SUPABASE_URL` which is already in env: `https://ypuakpvkafbrpzvefqim.supabase.co/functions/v1/agent-run`
- The auth token is already sent in the `Authorization: Bearer <token>` header in `agent-client.ts` — no change needed there.
- Do NOT touch `apps/api/` — it gets deleted in Task 5.
- Do NOT touch `turbo.json` — it gets cleaned up in Task 5.
- The `.env` and `.env.example` files are at the repo root, not in `apps/web/`.
- `apps/web/.env.local` is gitignored (see `.gitignore` line `.env.local`) — but still modify it so the dev server works.
- When searching for imports of `@/lib/api`, use grep for `from '@/lib/api'` or `from "../lib/api"` or `from "./api"` across `apps/web/src/`.
