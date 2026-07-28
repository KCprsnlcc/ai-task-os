# Design: Migrate Agent Endpoint to Supabase Edge Function

**Date:** 2026-07-28
**Status:** Approved

## Summary

Replace the local Hono API server (`apps/api`) with a single Supabase edge function that handles the AI agent run endpoint. All CRUD operations stay browser→Supabase directly (via RLS). The edge function is the only server-side component — it runs the AI agent harness with the OpenRouter key and streams responses back via SSE.

## Motivation

- **Zero local setup**: No API server to run. Open the browser and everything works.
- **Edge performance**: The agent run (which calls OpenRouter and processes AI responses) benefits from being globally distributed.
- **Consolidation**: Everything hosted on Supabase — one platform, one deploy.

## Architecture

```
Browser ──CRUD──→ Supabase (direct, RLS-scoped)     [no change]
Browser ──POST──→ Edge Function (agent-run)         [new]
                     ├── verify JWT (built-in, verify_jwt=true)
                     ├── create admin Supabase client (service role key)
                     ├── create SupabaseTaskService
                     ├── create Agent + OpenRouterClient
                     ├── load conversation history
                     ├── run agent (tool calls hit Supabase via service)
                     └── stream SSE response back to browser
```

## Code Organization

### Move SupabaseTaskService to @tusk/shared

The server-side `SupabaseTaskService` (currently in `apps/api/src/services/supabase-task-service.ts`) moves to `packages/shared/src/services/supabase-task-service.ts`.

- `@supabase/supabase-js` added as a devDependency of `@tusk/shared` (type-only import for `SupabaseClient`).
- Exported from `@tusk/shared` main entry.
- `apps/api` imports it from `@tusk/shared` (until deleted).
- The browser-side `SupabaseTaskService` (in `apps/web/src/lib/`) stays as-is — it uses the browser Supabase client (anon key, RLS-scoped) and is a separate implementation.

### New directory: `supabase/functions/agent-run/`

- `index.ts` — Deno entry point (the edge function itself)
- `deno.json` — import map (maps `@supabase/supabase-js` to esm.sh)
- `edge-bundle.js` — esbuild output (generated, gitignored)

## Build Pipeline

### esbuild bundle

Add `esbuild` as a devDependency to `@tusk/shared`.

Create `packages/shared/scripts/bundle-edge.mts`:
- Entry: `@tusk/shared` main exports (includes Agent, OpenRouterClient, SupabaseTaskService, all types)
- Inlines: `zod`, `zod-to-json-schema` (bundled into the output)
- External: `@supabase/supabase-js` (resolved by Deno import map at runtime)
- Output: `supabase/functions/agent-run/edge-bundle.js` (ESM format, platform=browser for Deno compat)
- Target: es2022

### Scripts

- `packages/shared` package.json: `"build:edge": "tsx scripts/bundle-edge.mts"`
- Root package.json: `"build:edge": "pnpm --filter @tusk/shared build:edge"`
- `turbo.json`: Add `build:edge` task

### .gitignore

Add `supabase/functions/agent-run/edge-bundle.js` — generated file, not committed.

## Edge Function (`index.ts`)

The Deno entry point:

1. **Receive POST** with `{ conversationId, message }` in the body
2. **Get user ID** — create a Supabase client with the caller's JWT (from Authorization header), call `auth.getUser()` to extract the user ID. Reject with 401 if no valid user.
3. **Create admin client** — `createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))` (automatically available in edge functions)
4. **Create SupabaseTaskService** with the admin client
5. **Create Agent** with `OpenRouterClient` (key from `Deno.env.get('OPENROUTER_API_KEY')`, model from `OPENROUTER_MODEL`, base URL from `OPENROUTER_BASE_URL`)
6. **Load history** — `service.listMessages(userId, conversationId)`, then `agent.loadHistory(history)`
7. **Run agent** with SSE streaming — return a `Response` with `Content-Type: text/event-stream` and a `ReadableStream` body that writes `data: <json>\n\n` events as they come from the agent's streaming callback
8. **Final event** — write `data: {"type":"result",...}\n\n` with the structured result
9. **Error handling** — any error writes `data: {"type":"error","message":"..."}\n\n` and closes the stream

### `deno.json`

```json
{
  "imports": {
    "@supabase/supabase-js": "https://esm.sh/@supabase/supabase-js@2.45.4"
  }
}
```

### `verify_jwt: true`

Supabase automatically rejects requests without a valid JWT. The browser sends the auth token in the `Authorization: Bearer <token>` header (already wired in `agent-client.ts`).

## Web App Changes

### `agent-client.ts`

Update the fetch URL from `${env.apiUrl}/agent/run` to the edge function URL:

```typescript
const edgeUrl = `${env.supabaseUrl}/functions/v1/agent-run`;
```

Derived from `VITE_SUPABASE_URL` (already in env). No new env var needed. The auth token is already sent in the `Authorization` header.

### Remove `VITE_API_URL`

- Remove from `apps/web/.env.local`, root `.env`, `.env.example`
- Remove `apiUrl` from `apps/web/src/lib/env.ts`
- Remove the Vite proxy config for `/api` in `vite.config.ts`

### Delete `apps/api`

The entire `apps/api` package is deleted:
- The Hono server, routes, auth middleware, supabase clients, factory
- The `SupabaseTaskService` has been moved to `@tusk/shared`
- Route tests (`api.test.ts`) are deleted — they test routes that no longer exist
- Agent harness tests in `@tusk/shared` remain (they test the harness directly)
- Remove `@tusk/api` from root `package.json` workspace config and `turbo.json`

### Clean up dead code in `apps/web/src/lib/api.ts`

The `HttpTaskService` class and `api` HTTP client object are dead code — CRUD now goes through `SupabaseTaskService` (browser-side) and the agent goes through the edge function. Remove:
- The `HttpTaskService` class
- The `api` object and `request` function
- The `ApiError` class
- The `api` re-export from `apps/web/src/hooks/use-tasks.ts`
- Keep only any types still needed (if any). If the file becomes empty, delete it.

### `pnpm-lock.yaml`

Regenerate after removing `apps/api` and adding `esbuild`.

## Deployment & Secrets

### Deploy via Supabase MCP

1. Run `pnpm build:edge` to generate `edge-bundle.js`
2. Read `index.ts`, `deno.json`, `edge-bundle.js` contents
3. Call `deploy_edge_function` MCP tool with:
   - `project_id: ypuakpvkafbrpzvefqim`
   - `name: agent-run`
   - `verify_jwt: true`
   - `entrypoint_path: index.ts`
   - `files: [{name: "index.ts", content: ...}, {name: "deno.json", content: ...}, {name: "edge-bundle.js", content: ...}]`

### Edge function secrets

Set via Supabase dashboard or CLI:
```bash
supabase secrets set OPENROUTER_API_KEY=sk-or-v1-... --project-ref ypuakpvkafbrpzvefqim
```

These env vars are automatically available:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

These need to be set as secrets:
- `OPENROUTER_API_KEY`
- `OPENROUTER_MODEL` (default: `openai/gpt-4o-mini`)
- `OPENROUTER_BASE_URL` (default: `https://openrouter.ai/api/v1`)

### Testing after deploy

1. Run `pnpm --filter @tusk/web dev`
2. Open http://localhost:5173, sign in
3. Create a conversation, send a message
4. The agent should stream a response via the edge function
5. Verify tool calls (e.g., "create a task") work — the agent creates tasks via the service role key

## Error Handling

- **Missing auth**: Supabase rejects the request before the function runs (verify_jwt=true)
- **Invalid body**: Function returns 400 with `{ error: "conversationId and message are required" }`
- **OpenRouter error**: Agent catches it, writes SSE error event, closes stream
- **Supabase error**: Service methods throw, agent catches and reports via SSE error event
- **Cold start**: Edge functions have ~100ms cold start. The esbuild bundle keeps the file size minimal to reduce this.

## What Doesn't Change

- Browser-side CRUD (direct to Supabase via RLS) — already working
- `@tusk/shared` AI harness tests (planner, validator, registry, agent end-to-end)
- All frontend hooks, components, views
- Database schema and RLS policies
- The `0003_user_id_defaults.sql` migration (auth.uid() defaults)

## File Changes Summary

**New files:**
- `packages/shared/src/services/supabase-task-service.ts` (moved from apps/api)
- `packages/shared/scripts/bundle-edge.mts`
- `supabase/functions/agent-run/index.ts`
- `supabase/functions/agent-run/deno.json`
- `supabase/functions/agent-run/.gitignore` (or root .gitignore entry)

**Modified files:**
- `packages/shared/package.json` (add esbuild devDep, build:edge script, @supabase/supabase-js devDep, services export)
- `packages/shared/src/index.ts` (export services)
- `pnpm-workspace.yaml` or root `package.json` (remove apps/api workspace)
- `turbo.json` (remove @tusk/api, add build:edge task)
- `apps/web/src/lib/agent-client.ts` (update URL to edge function)
- `apps/web/src/lib/env.ts` (remove apiUrl)
- `apps/web/src/lib/api.ts` (remove dead HttpTaskService, api, ApiError — or delete file)
- `apps/web/src/hooks/use-tasks.ts` (remove api re-export)
- `apps/web/.env.local` (remove VITE_API_URL)
- `apps/web/vite.config.ts` (remove proxy config)
- `.env`, `.env.example` (remove VITE_API_URL)
- `.gitignore` (add edge-bundle.js)

**Deleted:**
- `apps/api/` (entire directory)
- `pnpm-lock.yaml` changes (regenerated)
