/**
 * MockLLMClient
 *
 * Deterministic, offline `LLMClient` used for development and tests. It inspects
 * the last user message and emits canned tool calls + a confirmation string —
 * no network, no API key. This is what makes the entire agent harness runnable
 * with zero configuration.
 *
 * The matcher is intentionally simple (keyword based) but covers the canonical
 * requests from the project brief. For anything unmatched it returns a short
 * prose response so the UI still feels alive.
 */

import type { LLMClient, LLMCompletionRequest, LLMCompletionResponse, LLMToolCall } from '../types';

export class MockLLMClient implements LLMClient {
  readonly model = 'mock/gpt-4o-mini';
  private callCount = 0;

  async complete(req: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    this.callCount++;
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
    const text = (lastUser?.content ?? '').toLowerCase();
    const toolCalls = this.matchIntent(text, req);

    // If the previous assistant turn already emitted tool calls, this turn is
    // the follow-up after tool results — produce a final confirmation.
    const hadToolResults = req.messages.some((m) => m.role === 'tool');
    if (hadToolResults || toolCalls.length === 0) {
      const content = this.finalResponse(text, toolCalls.length > 0);
      if (req.stream) req.onDelta?.(content);
      return {
        message: { role: 'assistant', content },
        model: this.model,
        finishReason: 'stop',
        promptTokenCount: Math.ceil(text.length / 4),
        completionTokenCount: Math.ceil(content.length / 4),
        totalTokenCount: Math.ceil((text.length + content.length) / 4),
      };
    }

    const content = '';
    return {
      message: { role: 'assistant', content, toolCalls },
      model: this.model,
      finishReason: 'tool_calls',
      promptTokenCount: Math.ceil(text.length / 4),
      completionTokenCount: 8,
      totalTokenCount: Math.ceil(text.length / 4) + 8,
    };
  }

  private matchIntent(text: string, req: LLMCompletionRequest): LLMToolCall[] {
    const calls: LLMToolCall[] = [];
    const id = () => `call_${this.callCount}_${calls.length}`;

    // Create task: "create a task to ... tomorrow at 3 PM"
    const createMatch = text.match(
      /create (?:a )?(?:task|todo)\b.*?(?:to |called |named |for )?(.+)/,
    );
    if (createMatch && !text.includes('delete')) {
      const title = (createMatch[1] ?? '')
        .replace(/^(to|for|called|named)\s+/i, '')
        .replace(/\.$/, '')
        .trim();
      const due = parseRelativeDate(text);
      calls.push({
        id: id(),
        name: 'create_task',
        arguments: JSON.stringify({
          title: title || 'New task',
          priority: priorityFromText(text),
          ...(due ? { dueDate: due } : {}),
        }),
      });
      return calls;
    }

    // Delete every completed task
    if (text.includes('delete') && text.includes('completed')) {
      calls.push({
        id: id(),
        name: 'get_tasks',
        arguments: JSON.stringify({ status: 'completed' }),
      });
      return calls;
    }

    // Show only urgent work
    if (/(show|list|see).*(urgent|high priority)/.test(text)) {
      calls.push({
        id: id(),
        name: 'filter_tasks',
        arguments: JSON.stringify({ priority: 'urgent' }),
      });
      return calls;
    }

    // Summarize this week
    if (/summar|what should i|this week/.test(text)) {
      calls.push({
        id: id(),
        name: 'summarize_tasks',
        arguments: JSON.stringify({ scope: 'this_week' }),
      });
      return calls;
    }

    // Mark all finance-related as completed
    if (/mark.*completed/.test(text) && /finance|related/.test(text)) {
      calls.push({
        id: id(),
        name: 'search_tasks',
        arguments: JSON.stringify({ query: 'finance' }),
      });
      return calls;
    }

    // Reschedule everything due today to Friday
    if (/reschedule|move.*to friday|move.*into next week/.test(text)) {
      const target = text.includes('friday')
        ? nextWeekday(5)
        : text.includes('next week')
          ? nextWeek()
          : nextWeekday(5);
      calls.push({
        id: id(),
        name: 'schedule_tasks',
        arguments: JSON.stringify({ scope: 'due_today', targetDate: target }),
      });
      return calls;
    }

    // Show today / what's due
    if (/today|what'?s due|upcoming/.test(text)) {
      calls.push({
        id: id(),
        name: 'get_tasks',
        arguments: JSON.stringify({ status: 'active', sortField: 'dueDate', sortDirection: 'asc' }),
      });
      return calls;
    }

    void req;
    return calls;
  }

  private finalResponse(text: string, hadTools: boolean): string {
    if (!hadTools) {
      if (text.trim().length === 0) return 'How can I help you stay on top of your tasks?';
      // Out-of-scope: no tool matched. Mirror the friendly in-product message
      // the real model is now prompted to produce (see PromptBuilder rule 9 and
      // ResponseFormatter.OUT_OF_SCOPE_MESSAGE). Keeps dev parity.
      return 'I can only operate your tasks — create, organize, complete, delete, and summarize them. Try "Create a task to finish my proposal tomorrow at 3 PM" or "Delete every completed task".';
    }
    return 'Done. Let me know what else you need.';
  }
}

// ─── Date helpers (deterministic, no external deps) ──────────────────────────

function parseRelativeDate(text: string): string | undefined {
  const now = new Date();
  if (/tomorrow/.test(text)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const time = text.match(/(\d{1,2})\s*(am|pm)/i);
    if (time) {
      let h = parseInt(time[1] ?? '0', 10);
      const ap = (time[2] ?? 'am').toLowerCase();
      if (ap === 'pm' && h !== 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      d.setHours(h, 0, 0, 0);
    }
    return d.toISOString();
  }
  if (/today/.test(text)) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0, 0, 0).toISOString();
  }
  if (/next week/.test(text)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
    return d.toISOString();
  }
  return undefined;
}

function priorityFromText(text: string): 'low' | 'medium' | 'high' | 'urgent' {
  if (/urgent/.test(text)) return 'urgent';
  if (/high/.test(text)) return 'high';
  if (/low/.test(text)) return 'low';
  return 'medium';
}

function nextWeekday(targetDow: number): string {
  const now = new Date();
  const cur = (now.getDay() + 6) % 7; // Mon=0
  const target = (targetDow + 6) % 7;
  let diff = target - cur;
  if (diff <= 0) diff += 7;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

function nextWeek(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  return d.toISOString().slice(0, 10);
}
