# Task 3 Brief: Create the edge function

## Context
This is Task 3 of the edge function migration. Task 2 created the esbuild bundle script that produces `supabase/functions/agent-run/edge-bundle.js`. Now we need the actual Deno edge function entry point (`index.ts`) and the Deno import map (`deno.json`).

## Steps

### Step 1: Create deno.json

Create `supabase/functions/agent-run/deno.json`:
```json
{
  "imports": {
    "@supabase/supabase-js": "https://esm.sh/@supabase/supabase-js@2.46.2"
  }
}
```

### Step 2: Create the edge function entry point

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

### Step 3: Verify the bundle exists

Run: `pnpm --filter @tusk/shared build:edge`
Expected: `edge-bundle.js` is regenerated in `supabase/functions/agent-run/`.

### Step 4: Commit

```bash
git add supabase/functions/agent-run/index.ts supabase/functions/agent-run/deno.json
git commit -m "feat: add agent-run Supabase edge function"
```

## Important notes
- The `edge-bundle.js` file is gitignored (generated by the build script) — do NOT commit it.
- The edge function runs on Deno, not Node. Use `Deno.env.get()` not `process.env`.
- `@supabase/supabase-js` is imported from the Deno import map (esm.sh URL), NOT from node_modules.
- The `Agent`, `OpenRouterClient`, `SupabaseTaskService`, `NoopExecutionLogger` are all exported from the bundle (`./edge-bundle.js`).
- `verify_jwt: true` is set at deploy time (Task 6), not in the code — Supabase handles JWT verification before the function runs.
- This file will NOT be typechecked by the project's TypeScript config (it's Deno code, not part of the workspace). Do NOT add it to any tsconfig.
- Do NOT touch any files in `apps/api/`, `apps/web/`, `packages/shared/`, or `turbo.json` — only create the two new files in `supabase/functions/agent-run/`.
