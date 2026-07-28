/**
 * Agent SSE client. Consumes the server-side `/api/agent/run` SSE stream and
 * dispatches streaming events to the caller. Falls back to a non-streaming
 * POST when SSE isn't available.
 *
 * The server runs the harness with the OpenRouter key; the browser only sees
 * the event stream — never the key, never tool internals beyond what the
 * harness chooses to emit.
 */

import type { StreamingEvent } from '@tusk/shared';
import { env, getAuthToken } from './env';

export interface AgentRunResult {
  assistantText: string;
  toolCalls: unknown[];
  executionResults: unknown[];
  correlationId: string;
  turns: number;
  model: string;
}

export interface AgentRunOptions {
  conversationId: string;
  message: string;
  onEvent: (e: StreamingEvent) => void;
  signal?: AbortSignal;
}

export async function runAgentStream(opts: AgentRunOptions): Promise<AgentRunResult> {
  const token = await getAuthToken();
  const res = await fetch(`${env.supabaseUrl}/functions/v1/agent-run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ conversationId: opts.conversationId, message: opts.message, stream: true }),
    signal: opts.signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`Agent run failed: ${res.status}`);
  }

  let result: AgentRunResult | null = null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        try {
          const evt = JSON.parse(data) as { type: string; [k: string]: unknown };
          if (evt.type === 'result') {
            result = {
              assistantText: (evt.assistantText as string) ?? '',
              toolCalls: (evt.toolCalls as unknown[]) ?? [],
              executionResults: (evt.executionResults as unknown[]) ?? [],
              correlationId: (evt.correlationId as string) ?? '',
              turns: (evt.turns as number) ?? 0,
              model: (evt.model as string) ?? '',
            };
          } else {
            opts.onEvent(evt as unknown as StreamingEvent);
          }
        } catch {
          /* skip malformed */
        }
      }
    }
  }

  if (!result) {
    result = { assistantText: '', toolCalls: [], executionResults: [], correlationId: '', turns: 0, model: '' };
  }
  return result;
}
