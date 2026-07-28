# Edge Function Agent Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the local Hono API server with a Supabase edge function that runs the AI agent, keeping all CRUD browser-side via Supabase RLS.

**Architecture:** The `SupabaseTaskService` (server-side, service-role key) moves from `apps/api` to `@tusk/shared`. An esbuild script bundles `@tusk/shared` into a single JS file for the Deno runtime. A Supabase edge function (`agent-run`) imports the bundle, creates an `Agent` with `OpenRouterClient`, and streams SSE responses. The web app's `agent-client.ts` points to the edge function URL. `apps/api` is deleted entirely.

**Tech Stack:** Supabase Edge Functions (Deno), esbuild, `@tusk/shared` (AI harness), `@supabase/supabase-js` via esm.sh, OpenRouter API, SSE streaming.

## Global Constraints

- Strict TypeScript, `noImplicitAny`, `noUncheckedIndexedAccess`.
- The AI harness in `@tusk/shared` has no Node-specific imports — it uses global `fetch` only.
- Edge functions run on Deno — URL-based imports via import map, no `require()`, no `process.env` (use `Deno.env.get()`).
- `@supabase/supabase-js` is the only external runtime dependency (via esm.sh). `zod` and `zod-to-json-schema` are bundled by esbuild.
- `verify_jwt: true` on the edge function — Supabase rejects requests without a valid JWT automatically.
- The browser already sends `Authorization: Bearer <token>` in `agent-client.ts`.
- Supabase project ref: `ypuakpvkafbrpzvefqim`.
- Edge function URL pattern: `https://ypuakpvkafbrpzvefqim.supabase.co/functions/v1/agent-run`.

---

## File Structure

**New files:**
- `packages/shared/src/services/supabase-task-service.ts` — Server-side TaskService (moved from `apps/api`), uses admin Supabase client.
- `packages/shared/src/services/index.ts` — Re-export barrel for services.
- `packages/shared/scripts/bundle-edge.mts` — esbuild bundler script.
- `supabase/functions/agent-run/index.ts` — Deno edge function entry point.
- `supabase/functions/agent-run/deno.json` — Deno import map.

**Modified files:**
- `packages/shared/package.json` — Add `esbuild`, `@supabase/supabase-js` devDeps, `build:edge` script.
- `packages/shared/src/index.ts` — Export services.
- `packages/shared/tsconfig.json` — Include services dir.
- `apps/web/src/lib/agent-client.ts` — Point to edge function URL.
- `apps/web/src/lib/env.ts` — Remove `apiUrl`.
- `apps/web/src/lib/api.ts` — Delete dead code (HttpTaskService, api, ApiError).
- `apps/web/src/hooks/use-tasks.ts` — Remove `api` re-export.
- `apps/web/.env.local` — Remove `VITE_API_URL`.
- `apps/web/vite.config.ts` — Remove proxy config.
- `.env` — Remove `VITE_API_URL`.
- `.env.example` — Remove `VITE_API_URL`.
- `.gitignore` — Add `supabase/functions/agent-run/edge-bundle.js`.
- `turbo.json` — Remove `VITE_API_URL` from globalEnv, add `build:edge` task.
- `pnpm-workspace.yaml` — No change needed (apps/* glob still works, but apps/api will be gone).

**Deleted:**
- `apps/api/` — Entire directory.

---

### Task 1: Move SupabaseTaskService to @tusk/shared

**Files:**
- Create: `packages/shared/src/services/supabase-task-service.ts`
- Create: `packages/shared/src/services/index.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/shared/package.json`
- Modify: `packages/shared/tsconfig.json`

**Interfaces:**
- Produces: `SupabaseTaskService` class exported from `@tusk/shared`, constructor takes `SupabaseClient` (admin, service-role). Same `TaskService` interface as before.

- [ ] **Step 1: Copy the SupabaseTaskService source**

Copy the entire contents of `apps/api/src/services/supabase-task-service.ts` to `packages/shared/src/services/supabase-task-service.ts`.

Change the imports at the top from:
```typescript
import type { TaskService, TaskQuery } from '@tusk/shared';
import type { Task, TaskCreateInput, ... } from '@tusk/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
```
To relative imports:
```typescript
import type { TaskService, TaskQuery } from '../types';
import type { Task, TaskCreateInput, TaskUpdateInput, Conversation, Message, ToolCall, ExecutionLog, UserPreferences, Category, Label, Analytics, Notification, NotificationKind, ActivityLog } from '../schemas/domain';
import type { SupabaseClient } from '@supabase/supabase-js';
```

Keep everything else identical — all the methods, row mappers, `computeStreak` helper.

- [ ] **Step 2: Create services barrel export**

Create `packages/shared/src/services/index.ts`:
```typescript
export * from './supabase-task-service';
```

- [ ] **Step 3: Export services from the main barrel**

Modify `packages/shared/src/index.ts` — add after the existing exports:
```typescript
export * from './services';
```

- [ ] **Step 4: Add @supabase/supabase-js as devDependency**

In `packages/shared/package.json`, add to `devDependencies`:
```json
"@supabase/supabase-js": "^2.46.2"
```

Run: `pnpm install`

- [ ] **Step 5: Verify typecheck passes**

Run: `pnpm --filter @tusk/shared build && pnpm --filter @tusk/shared typecheck`
Expected: PASS with zero errors.

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/services/ packages/shared/src/index.ts packages/shared/package.json packages/shared/tsconfig.json
git commit -m "refactor: move SupabaseTaskService to @tusk/shared"
```

---

### Task 2: Create the esbuild bundle script

**Files:**
- Create: `packages/shared/scripts/bundle-edge.mts`
- Modify: `packages/shared/package.json`

**Interfaces:**
- Produces: `supabase/functions/agent-run/edge-bundle.js` — ESM bundle containing all of `@tusk/shared` (AI harness, schemas, services) with `zod` and `zod-to-json-schema` inlined. `@supabase/supabase-js` is external.

- [ ] **Step 1: Add esbuild as a devDependency**

In `packages/shared/package.json`, add to `devDependencies`:
```json
"esbuild": "^0.24.0"
```

Run: `pnpm install`

- [ ] **Step 2: Create the bundle script**

Create `packages/shared/scripts/bundle-edge.mts`:
```typescript
/**
 * esbuild bundler for the Supabase edge function.
 *
 * Bundles @tusk/shared (AI harness, schemas, SupabaseTaskService) into a
 * single ESM file for the Deno runtime. zod and zod-to-json-schema are
 * inlined. @supabase/supabase-js is marked external (resolved by the Deno
 * import map at runtime via esm.sh).
 */
import { build } from 'esbuild';
import { mkdir, dirname } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../../supabase/functions/agent-run');
const outFile = path.join(outDir, 'edge-bundle.js');

await mkdir(dirname(outFile), { recursive: true });

await build({
  entryPoints: [path.resolve(__dirname, '../src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: outFile,
  external: ['@supabase/supabase-js'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});

console.log(`Edge bundle written to ${outFile}`);
```

- [ ] **Step 3: Add build:edge script to package.json**

In `packages/shared/package.json`, add to `scripts`:
```json
"build:edge": "tsx scripts/bundle-edge.mts"
```

- [ ] **Step 4: Run the bundle script to verify it works**

Run: `pnpm --filter @tusk/shared build:edge`
Expected: Creates `supabase/functions/agent-run/edge-bundle.js` with no errors. The file should contain bundled JS.

- [ ] **Step 5: Add edge-bundle.js to .gitignore**

In `.gitignore`, add after the "Build outputs" section:
```
# Edge function bundle (generated)
supabase/functions/agent-run/edge-bundle.js
```

- [ ] **Step 6: Commit**

```bash
git add packages/shared/scripts/ packages/shared/package.json .gitignore
git commit -m "build: add esbuild bundle script for edge function"
```

---

### Task 3: Create the edge function

**Files:**
- Create: `supabase/functions/agent-run/index.ts`
- Create: `supabase/functions/agent-run/deno.json`

**Interfaces:**
- Consumes: `edge-bundle.js` (from Task 2) — exports `Agent`, `OpenRouterClient`, `SupabaseTaskService`, `NoopExecutionLogger`, `StreamingEvent` type.
- Produces: A Deno edge function that accepts POST `{ conversationId, message }` with a JWT, runs the agent, and streams SSE responses.

- [ ] **Step 1: Create deno.json**

Create `supabase/functions/agent-run/deno.json`:
```json
{
  "imports": {
    "@supabase/supabase-js": "https://esm.sh/@supabase/supabase-js@2.46.2"
  }
}
```

- [ ] **Step 2: Create the edge function entry point**

Create `supabase/functions/agent-run/index.ts`:
```typescript
/**
 * Tusk agent-run edge function.
 *
 * Receives a POST with { conversationId, message } and a valid JWT.
 * Runs the AI agent harness (bundled from @tusk/shared) with the
 * OpenRouter key (from edge function secrets) and a SupabaseTaskService
 * backed by the service-role key. Streams SSE events back to the client.
 *
 * Env vars (auto-available): SUPABASE_URL, SUPABASE_ANON_KEY,
 *   SUPABASE_SERVICE_ROLE_KEY
 * Env vars (secrets): OPENROUTER_API_KEY, OPENROUTER_MODEL,
 *   OPENROUTER_BASE_URL
 */

import { createClient } from '@supabase/supabase-js';
import {
  Agent,
  OpenRouterClient,
  SupabaseTaskService,
  NoopExecutionLogger,
} from './edge-bundle.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const OPENROUTER_API_KEY = Deno.env.get('OPENROUTER_API_KEY')!;
const OPENROUTER_MODEL = Deno.env.get('OPENROUTER_MODEL') ?? 'openai/gpt-4o-mini';
const OPENROUTER_BASE_URL = Deno.env.get('OPENROUTER_BASE_URL') ?? 'https://openrouter.ai/api/v1';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Extract JWT from Authorization header.
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Verify the JWT and get the user ID.
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired token' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const userId = userData.user.id;

  // Parse the request body.
  const body = await req.json().catch(() => ({}));
  const conversationId: string | undefined = body.conversationId;
  const message: string | undefined = body.message;
  if (!conversationId || !message) {
    return new Response(
      JSON.stringify({ error: 'conversationId and message are required' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Create the admin Supabase client + TaskService.
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const service = new SupabaseTaskService(adminClient);

  // Create the Agent.
  const llm = new OpenRouterClient({
    apiKey: OPENROUTER_API_KEY,
    baseUrl: OPENROUTER_BASE_URL,
    model: OPENROUTER_MODEL,
  });
  const agent = new Agent({ llm, logger: new NoopExecutionLogger() });

  // Load conversation history.
  agent.resetMemory();
  try {
    const history = await service.listMessages(userId, conversationId);
    agent.loadHistory(history);
  } catch {
    // History load failure is non-fatal.
  }

  // Stream SSE response.
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const result = await agent.run(userId, conversationId, message, service, async (e) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        });
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'result', ...result })}\n\n`),
        );
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Agent failed';
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'error', message: errorMsg })}\n\n`),
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
});
```

- [ ] **Step 3: Verify the bundle exists**

Run: `pnpm --filter @tusk/shared build:edge`
Expected: `edge-bundle.js` is regenerated in `supabase/functions/agent-run/`.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/agent-run/index.ts supabase/functions/agent-run/deno.json
git commit -m "feat: add agent-run Supabase edge function"
```

---

### Task 4: Update web app to call the edge function

**Files:**
- Modify: `apps/web/src/lib/agent-client.ts`
- Modify: `apps/web/src/lib/env.ts`
- Modify: `apps/web/src/lib/api.ts`
- Modify: `apps/web/src/hooks/use-tasks.ts`
- Modify: `apps/web/.env.local`
- Modify: `apps/web/vite.config.ts`
- Modify: `.env`
- Modify: `.env.example`

**Interfaces:**
- Consumes: Edge function URL derived from `VITE_SUPABASE_URL`.
- Produces: `runAgentStream()` calls the edge function instead of the local API server.

- [ ] **Step 1: Update agent-client.ts to call the edge function**

In `apps/web/src/lib/agent-client.ts`, change the fetch URL. Replace:
```typescript
import { env, getAuthToken } from './env';
```
with:
```typescript
import { env, getAuthToken } from './env';
```
(keep the import — `env` still has `supabaseUrl`).

Then replace line 32:
```typescript
  const res = await fetch(`${env.apiUrl}/agent/run`, {
```
with:
```typescript
  const res = await fetch(`${env.supabaseUrl}/functions/v1/agent-run`, {
```

- [ ] **Step 2: Remove apiUrl from env.ts**

In `apps/web/src/lib/env.ts`, remove the `apiUrl` line. The file becomes:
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

- [ ] **Step 3: Delete dead code in api.ts**

Replace the entire contents of `apps/web/src/lib/api.ts` with just the types re-export (if anything still imports from it). Check first: the only remaining import from `@/lib/api` is the `api` re-export in `use-tasks.ts` (which we'll remove in step 4). After that, nothing imports from `api.ts`. Delete the file.

Run: search for any remaining imports of `@/lib/api` — if none, delete the file.

- [ ] **Step 4: Remove api re-export from use-tasks.ts**

In `apps/web/src/hooks/use-tasks.ts`, remove the last two lines:
```typescript
// Re-export api for convenience (agent SSE client).
export { api } from '@/lib/api';
```

- [ ] **Step 5: Remove VITE_API_URL from env files**

In `apps/web/.env.local`, remove the line:
```
VITE_API_URL=http://localhost:8787/api
```

In `.env`, remove the line:
```
VITE_API_URL=http://localhost:8787/api
```

In `.env.example`, remove the line:
```
VITE_API_URL=http://localhost:8787/api
```
And any comment referencing it.

- [ ] **Step 6: Remove Vite proxy config**

In `apps/web/vite.config.ts`, remove the `proxy` block from `server`:
```typescript
  server: {
    port: 5173,
  },
```
(Remove the `proxy: { '/api': { target: ..., changeOrigin: true } }` block.)

- [ ] **Step 7: Verify typecheck passes**

Run: `pnpm --filter @tusk/shared build && pnpm --filter @tusk/web typecheck`
Expected: PASS with zero errors. If `env.ts` is missing `apiUrl` and something still references it, fix the reference.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/agent-client.ts apps/web/src/lib/env.ts apps/web/src/lib/api.ts apps/web/src/hooks/use-tasks.ts apps/web/.env.local apps/web/vite.config.ts .env .env.example
git commit -m "feat: point agent client to Supabase edge function"
```

---

### Task 5: Delete apps/api and clean up workspace

**Files:**
- Delete: `apps/api/` (entire directory)
- Modify: `turbo.json`
- Modify: root `package.json` (if it references @tusk/api)

**Interfaces:**
- Produces: A clean workspace with no `apps/api` package. The `@tusk/shared` package is the sole shared library.

- [ ] **Step 1: Delete the apps/api directory**

```bash
rm -rf apps/api
```

- [ ] **Step 2: Remove VITE_API_URL from turbo.json globalEnv**

In `turbo.json`, remove `"VITE_API_URL"` and `"API_PORT"` from the `globalEnv` array. Also add a `build:edge` task:
```json
"build:edge": {
  "dependsOn": ["^build"],
  "outputs": ["../../supabase/functions/agent-run/edge-bundle.js"],
  "cache": false
}
```

- [ ] **Step 3: Add build:edge to root package.json**

In root `package.json`, add to `scripts`:
```json
"build:edge": "pnpm --filter @tusk/shared build:edge"
```

- [ ] **Step 4: Reinstall dependencies**

Run: `pnpm install`
Expected: Lockfile regenerates without `@tusk/api` dependencies (hono, @hono/node-server, dotenv).

- [ ] **Step 5: Verify typecheck and tests pass**

Run: `pnpm typecheck && pnpm test`
Expected: All pass. The `@tusk/api` typecheck and test tasks are gone. The `@tusk/shared` tests (21 tests) still pass. The `@tusk/web` typecheck passes.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore: delete apps/api, replaced by Supabase edge function"
```

---

### Task 6: Deploy the edge function and set secrets

**Files:**
- No file changes — deployment is via Supabase MCP.

**Interfaces:**
- Produces: A live edge function at `https://ypuakpvkafbrpzvefqim.supabase.co/functions/v1/agent-run`.

- [ ] **Step 1: Build the edge bundle**

Run: `pnpm build:edge`
Expected: `supabase/functions/agent-run/edge-bundle.js` is generated.

- [ ] **Step 2: Read the edge function files**

Read the contents of:
- `supabase/functions/agent-run/index.ts`
- `supabase/functions/agent-run/deno.json`
- `supabase/functions/agent-run/edge-bundle.js`

- [ ] **Step 3: Deploy via Supabase MCP**

Call the `deploy_edge_function` MCP tool with:
- `project_id`: `ypuakpvkafbrpzvefqim`
- `name`: `agent-run`
- `entrypoint_path`: `index.ts`
- `verify_jwt`: `true`
- `files`: array of `{ name, content }` for all three files

- [ ] **Step 4: Set the OpenRouter API key as an edge function secret**

The OpenRouter key from `apps/api/.env` (before deletion) or from the user: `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`

Set via Supabase dashboard → Project Settings → Edge Functions → Secrets:
- `OPENROUTER_API_KEY` = the key value
- `OPENROUTER_MODEL` = `openai/gpt-4o-mini`
- `OPENROUTER_BASE_URL` = `https://openrouter.ai/api/v1`

(Or via CLI: `supabase secrets set OPENROUTER_API_KEY=... --project-ref ypuakpvkafbrpzvefqim`)

- [ ] **Step 5: Test the deployed edge function**

Run: `pnpm --filter @tusk/web dev`

Open http://localhost:5173, sign in, create a conversation, send: "Create a task to finish my proposal tomorrow at 3 PM"

Expected: The agent streams a response and creates a task. The task appears in the task list.

- [ ] **Step 6: Commit any final changes**

```bash
git add -A
git commit -m "chore: deploy agent-run edge function to Supabase"
```
(If there are no file changes, skip this step — deployment is remote.)
