/**
 * Agent SSE client. Consumes the server-side agent SSE stream.
 *
 * In production: goes through the Supabase edge function proxy.
 * In local dev (VITE_AGENT_URL set): calls the Python agent directly,
 * bypassing the edge function.
 */

import type { StreamingEvent } from '@tusk/shared';
import { env, getAuthToken } from './env';

const AGENT_URL = (import.meta.env.VITE_AGENT_URL as string) || '';
const USE_DIRECT = AGENT_URL.length > 0;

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
  /** Optional OpenRouter model slug override (validated against ALLOWED_MODELS server-side). */
  model?: string;
  onEvent: (e: StreamingEvent) => void;
  signal?: AbortSignal;
}

export async function runAgentStream(opts: AgentRunOptions): Promise<AgentRunResult> {
  const token = await getAuthToken();
  const url = USE_DIRECT ? `${AGENT_URL}/agent/run` : `${env.supabaseUrl}/functions/v1/agent-run`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(USE_DIRECT && token
        ? { 'x-tusk-user-id': _userIdFromToken(token), 'x-tusk-jwt': token }
        : {}),
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      conversationId: opts.conversationId,
      message: opts.message,
      model: opts.model,
      stream: true,
    }),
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

  // Process any remaining buffered data after the stream closes — the final
  // `result` event might not have a trailing `\n\n` if the stream ended
  // immediately after it.
  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const line of buffer.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try {
        const evt = JSON.parse(data) as { type: string; [k: string]: unknown };
        if (evt.type === 'result' && !result) {
          result = {
            assistantText: (evt.assistantText as string) ?? '',
            toolCalls: (evt.toolCalls as unknown[]) ?? [],
            executionResults: (evt.executionResults as unknown[]) ?? [],
            correlationId: (evt.correlationId as string) ?? '',
            turns: (evt.turns as number) ?? 0,
            model: (evt.model as string) ?? '',
          };
        }
      } catch {
        /* skip malformed */
      }
    }
  }

  if (!result) {
    result = { assistantText: '', toolCalls: [], executionResults: [], correlationId: '', turns: 0, model: '' };
  }
  return result;
}

/** Best-effort user-id extraction from a JWT (decodes payload, no verification). */
function _userIdFromToken(token: string): string {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]!));
    return (payload as Record<string, unknown>).sub as string;
  } catch {
    return 'local-dev-user';
  }
}
