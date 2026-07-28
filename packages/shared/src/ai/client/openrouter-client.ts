/**
 * OpenRouterClient
 *
 * Concrete `LLMClient` for OpenRouter's OpenAI-compatible API. Supports both
 * non-streaming and streaming completions with tool calling.
 *
 * Security: the API key is held only in this module (server-side in apps/api).
 * It is never logged, never sent to the client, and never exposed to tools.
 *
 * Note: this module uses the global `fetch` (Node 18+/browser). It has no
 * dependency on React or the DOM and is safe to use from the API server.
 */

import type {
  LLMClient,
  LLMCompletionRequest,
  LLMCompletionResponse,
  LLMMessage,
  LLMToolCall,
} from '../types';

export interface OpenRouterClientOptions {
  apiKey: string;
  baseUrl?: string;
  model: string;
  /** Optional fetch implementation (for tests). Defaults to global fetch. */
  fetch?: typeof fetch;
}

export class OpenRouterClient implements LLMClient {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OpenRouterClientOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    this.model = opts.model;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
  }

  async complete(req: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const stream = req.stream ?? false;
    if (stream) {
      return this.completeStreaming(req);
    }
    return this.completeOnce(req);
  }

  private async completeOnce(req: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const body = this.buildBody(req, false);
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok) {
      throw new Error(`OpenRouter error ${res.status}: ${await res.text()}`);
    }
    const json = (await res.json()) as OpenRouterNonStreamResponse;
    const choice = json.choices[0];
    if (!choice) throw new Error('OpenRouter returned no choices');
    return {
      message: toLLMMessage(choice.message),
      model: json.model ?? req.model,
      promptTokenCount: json.usage?.prompt_tokens,
      completionTokenCount: json.usage?.completion_tokens,
      totalTokenCount: json.usage?.total_tokens,
      finishReason: (choice.finish_reason as LLMCompletionResponse['finishReason']) ?? 'stop',
    };
  }

  private async completeStreaming(req: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const body = this.buildBody(req, true);
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`OpenRouter stream error ${res.status}: ${res.ok ? 'no body' : await res.text()}`);
    }

    let content = '';
    const toolCallAcc = new Map<number, { id: string; name: string; args: string }>();
    let finishReason: LLMCompletionResponse['finishReason'] = 'stop';
    let model = req.model;

    await parseSSE(res.body, (event) => {
      if (event === '[DONE]') return;
      let data: OpenRouterStreamDelta;
      try {
        data = JSON.parse(event);
      } catch {
        return;
      }
      if (data.model) model = data.model;
      const choice = data.choices?.[0];
      if (!choice) return;
      const delta = choice.delta;
      if (delta?.content) {
        content += delta.content;
        req.onDelta?.(delta.content);
      }
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const acc = toolCallAcc.get(idx) ?? { id: tc.id ?? '', name: '', args: '' };
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.name += tc.function.name;
          if (tc.function?.arguments) acc.args += tc.function.arguments;
          toolCallAcc.set(idx, acc);
        }
      }
      if (choice.finish_reason) {
        finishReason = (choice.finish_reason as LLMCompletionResponse['finishReason']) ?? 'stop';
      }
    });

    const toolCalls: LLMToolCall[] = [...toolCallAcc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => ({ id: v.id, name: v.name, arguments: v.args }));

    return {
      message: { role: 'assistant', content, toolCalls: toolCalls.length ? toolCalls : undefined },
      model,
      finishReason: toolCalls.length ? 'tool_calls' : finishReason,
    };
  }

  private buildBody(req: LLMCompletionRequest, stream: boolean): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map(serializeMessage),
      stream,
    };
    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools;
    }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    return body;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
      'HTTP-Referer': 'https://ai-task-os.local',
      'X-Title': 'AI Task OS',
    };
  }
}

// ─── Serialization helpers ───────────────────────────────────────────────────

function serializeMessage(m: LLMMessage): Record<string, unknown> {
  const out: Record<string, unknown> = { role: m.role, content: m.content };
  if (m.toolName) out.name = m.toolName;
  if (m.toolCallId) out.tool_call_id = m.toolCallId;
  if (m.toolCalls && m.toolCalls.length > 0) {
    out.tool_calls = m.toolCalls.map((tc) => ({
      id: tc.id,
      type: 'function',
      function: { name: tc.name, arguments: tc.arguments },
    }));
  }
  return out;
}

function toLLMMessage(m: OpenRouterMessage): LLMMessage {
  return {
    role: m.role,
    content: m.content ?? '',
    toolCalls: m.tool_calls?.map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: tc.function.arguments,
    })),
  };
}

// ─── Minimal SSE parser ──────────────────────────────────────────────────────

async function parseSSE(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIndex: number;
    while ((nlIndex = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nlIndex).trim();
      buffer = buffer.slice(nlIndex + 1);
      if (line === '') continue;
      if (line.startsWith('data: ')) {
        const data = line.slice(6);
        onEvent(data);
      }
    }
  }
}

// ─── Response types (subset of OpenAI schema) ────────────────────────────────

interface OpenRouterNonStreamResponse {
  model?: string;
  choices: { message: OpenRouterMessage; finish_reason: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}
interface OpenRouterMessage {
  role: LLMMessage['role'];
  content?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}
interface OpenRouterStreamDelta {
  model?: string;
  choices?: {
    delta: { content?: string; tool_calls?: { index?: number; id?: string; function: { name?: string; arguments?: string } }[] };
    finish_reason?: string;
  }[];
}
