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

function createAgent(): Agent {
  const llm = new OpenRouterClient({
    apiKey: env.openRouterApiKey,
    baseUrl: env.openRouterBaseUrl,
    model: env.openRouterModel,
  });
  return new Agent({ llm, logger: new ConsoleExecutionLogger() });
}

let sharedAgent: Agent | null = null;
let testAgent: Agent | null = null;

/** Test-only: inject a mock Agent (with MockLLMClient). */
export function setAgentForTests(a: Agent | null): void {
  testAgent = a;
  sharedAgent = null;
}

function getAgent(): Agent {
  if (testAgent) return testAgent;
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

  // Reset memory and load conversation history so the agent has context from
  // previous turns in this conversation.
  agentInstance.resetMemory();
  try {
    const history = await service.listMessages(userId, conversationId);
    agentInstance.loadHistory(history);
  } catch {
    // History load failure is non-fatal — proceed with empty memory.
  }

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
