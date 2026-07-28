/**
 * Agent route — runs the AI Agent Harness server-side and streams events to the
 * client via Server-Sent Events.
 *
 * Why server-side: the OpenRouter API key must never reach the browser. The
 * harness itself is framework-agnostic (@ai-task-os/shared), so we instantiate
 * it here with an OpenRouterClient (real key) or MockLLMClient (no key) and a
 * Supabase/in-memory TaskService. The web app simply consumes the SSE stream.
 *
 * SSE protocol (one event per line, `data: <json>\n\n`):
 *   { type: 'text', delta }
 *   { type: 'paused', reason: 'tool_calls' }
 *   { type: 'tool', toolName, status, message? }
 *   { type: 'resumed' }
 *   { type: 'done', content, toolCalls, executionResults, correlationId, ... }
 *   { type: 'error', message }
 */

import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  Agent,
  OpenRouterClient,
  MockLLMClient,
  ConsoleExecutionLogger,
  type StreamingEvent,
} from '@ai-task-os/shared';
import type { AuthVars } from '../auth';
import { getTaskService } from '../services/factory';
import { env } from '../env';

export const agent = new Hono<{ Variables: AuthVars }>();

// One Agent instance per process; the harness is stateless across turns except
// for conversation memory, which we reset per request (the web app sends
// conversationId; history is persisted in Supabase and could be reloaded).
function createAgent(): Agent {
  const llm = env.openRouterApiKey
    ? new OpenRouterClient({
        apiKey: env.openRouterApiKey,
        baseUrl: env.openRouterBaseUrl,
        model: env.openRouterModel,
      })
    : new MockLLMClient();
  return new Agent({ llm, logger: new ConsoleExecutionLogger() });
}

let sharedAgent: Agent | null = null;
function getAgent(): Agent {
  sharedAgent ??= createAgent();
  return sharedAgent;
}

agent.post('/run', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => ({}));
  const conversationId: string | undefined = body.conversationId;
  const message: string | undefined = body.message;
  const stream: boolean = body.stream ?? true;

  if (!conversationId || !message) {
    return c.json({ error: 'conversationId and message are required' }, 400);
  }

  const service = getTaskService();
  const agentInstance = getAgent();

  if (!stream) {
    const result = await agentInstance.run(userId, conversationId, message, service);
    return c.json(result);
  }

  return streamSSE(c, async (stream) => {
    try {
      const result = await agentInstance.run(userId, conversationId, message, service, async (e: StreamingEvent) => {
        await stream.writeSSE({ data: JSON.stringify(e) });
      });
      // Final event carries the structured result.
      await stream.writeSSE({ data: JSON.stringify({ type: 'result', ...result }) });
    } catch (err) {
      await stream.writeSSE({
        data: JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'Agent failed' }),
      });
    }
  });
});
