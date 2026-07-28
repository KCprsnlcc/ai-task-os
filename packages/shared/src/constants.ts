/**
 * Shared constants: priority ordering, default models, token budgets, retry
 * policies. Centralised so the harness, tools, and UI stay in sync.
 */

import type { Priority } from './schemas/domain';

/** Sort weight for priority comparisons (higher = more urgent). */
export const PRIORITY_WEIGHT: Record<Priority, number> = {
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

export const PRIORITY_ORDER: readonly Priority[] = ['urgent', 'high', 'medium', 'low'];

export const DEFAULT_MODEL = 'openai/gpt-4o-mini';

/** Soft token budget before the memory manager summarises older messages. */
export const CONTEXT_TOKEN_BUDGET = 6000;

/** Rough chars-per-token estimate for budget accounting without a tokenizer. */
export const CHARS_PER_TOKEN = 4;

export const MAX_RETRIES = 2;
export const TOOL_TIMEOUT_MS = 15_000;
export const STREAM_IDLE_TIMEOUT_MS = 30_000;

export const COST_PER_1K_INPUT_USD = 0.00015;
export const COST_PER_1K_OUTPUT_USD = 0.0006;
