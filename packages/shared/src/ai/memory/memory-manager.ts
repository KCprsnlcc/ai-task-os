/**
 * MemoryManager
 *
 * Single concern: assemble and maintain the memory layers that feed the
 * ContextBuilder. Memory is split into short-term (this conversation) and
 * long-term (summarised) layers. When the estimated token cost of the
 * short-term layer exceeds the budget, older messages are folded into a
 * `longContextSummary`.
 *
 * Layers tracked:
 *  - conversation messages (short-term)
 *  - long-context summary (long-term)
 *  - application memory (current filters, selected task, current screen)
 *  - execution history (recent tool calls + errors)
 *  - user preferences
 *
 * The manager never calls the LLM itself; summarisation is delegated to an
 * injected `Summariser` so it stays testable with a deterministic mock.
 */

import type { LLMMessage, UserPreferences } from '../types';
import type { Message, ToolCall } from '../../schemas/domain';
import { CONTEXT_TOKEN_BUDGET, CHARS_PER_TOKEN } from '../../constants';

export interface ApplicationMemory {
  currentScreen: string;
  currentFilters: Record<string, unknown>;
  selectedTaskId: string | null;
}

export interface Summariser {
  summarise(messages: Message[]): Promise<string>;
}

export interface MemorySnapshot {
  system: string;
  longContextSummary: string | null;
  messages: LLMMessage[];
  application: ApplicationMemory;
  recentToolCalls: ToolCall[];
  recentErrors: string[];
  preferences: UserPreferences | null;
}

export class MemoryManager {
  private messages: Message[] = [];
  private longContextSummary: string | null = null;
  private application: ApplicationMemory = {
    currentScreen: 'today',
    currentFilters: {},
    selectedTaskId: null,
  };
  private recentToolCalls: ToolCall[] = [];
  private recentErrors: string[] = [];
  private preferences: UserPreferences | null = null;

  constructor(private readonly summariser: Summariser) {}

  loadHistory(messages: Message[]): void {
    this.messages = [...messages];
  }

  appendMessage(msg: Message): void {
    this.messages.push(msg);
  }

  setApplication(patch: Partial<ApplicationMemory>): void {
    this.application = { ...this.application, ...patch };
  }

  recordToolCall(call: ToolCall): void {
    this.recentToolCalls = [...this.recentToolCalls.slice(-19), call];
    if (call.status === 'failed' && call.error) {
      this.recentErrors = [...this.recentErrors.slice(-9), call.error];
    }
  }

  setPreferences(prefs: UserPreferences): void {
    this.preferences = prefs;
  }

  /** Estimate token cost of the current short-term message list. */
  estimateTokens(): number {
    return Math.ceil(this.messages.reduce((sum, m) => sum + m.content.length, 0) / CHARS_PER_TOKEN);
  }

  /**
   * If the short-term layer exceeds the token budget, fold older messages into
   * the long-context summary. Returns true if compaction occurred.
   */
  async compactIfNeeded(): Promise<boolean> {
    if (this.estimateTokens() <= CONTEXT_TOKEN_BUDGET) return false;
    // Keep the most recent ~25% of messages; summarise the rest.
    const keepFrom = Math.max(1, Math.floor(this.messages.length * 0.25));
    const toSummarise = this.messages.slice(0, -keepFrom);
    if (toSummarise.length === 0) return false;
    const summary = await this.summariser.summarise(toSummarise);
    this.longContextSummary = this.longContextSummary
      ? `${this.longContextSummary}\n\n${summary}`
      : summary;
    this.messages = this.messages.slice(-keepFrom);
    return true;
  }

  snapshot(systemPrompt: string): MemorySnapshot {
    return {
      system: systemPrompt,
      longContextSummary: this.longContextSummary,
      messages: this.messages.map(toLLMMessage),
      application: { ...this.application },
      recentToolCalls: [...this.recentToolCalls],
      recentErrors: [...this.recentErrors],
      preferences: this.preferences,
    };
  }

  /** Reset everything except preferences (used on conversation switch). */
  reset(): void {
    this.messages = [];
    this.longContextSummary = null;
    this.recentToolCalls = [];
    this.recentErrors = [];
  }
}

function toLLMMessage(m: Message): LLMMessage {
  return {
    role: m.role,
    content: m.content,
    toolCalls: m.toolCalls.length ? undefined : undefined, // toolCalls carried separately by Dispatcher
  };
}
