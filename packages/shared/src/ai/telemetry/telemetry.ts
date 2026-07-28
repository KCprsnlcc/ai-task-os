/**
 * Telemetry + ExecutionLogger
 *
 * Single concern: observability. Every LLM call and tool execution emits a
 * structured TelemetryEvent. The console logger is the default; the API server
 * injects a Supabase-backed logger that persists to `execution_logs` /
 * `tool_calls`. Costs are estimated from token counts using the model rate
 * constants.
 */

import type { ExecutionLogger, TelemetryEvent } from '../types';
import {
  COST_PER_1K_INPUT_USD,
  COST_PER_1K_OUTPUT_USD,
} from '../../constants';

export function estimateCostUsd(
  promptTokens: number | undefined,
  completionTokens: number | undefined,
): number | undefined {
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  const p = promptTokens ?? 0;
  const c = completionTokens ?? 0;
  return Math.round(((p / 1000) * COST_PER_1K_INPUT_USD + (c / 1000) * COST_PER_1K_OUTPUT_USD) * 1_000_000) / 1_000_000;
}

export class ConsoleExecutionLogger implements ExecutionLogger {
  log(event: TelemetryEvent): void {
    // Structured single-line JSON for easy grep/log aggregation.
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ level: 'telemetry', ...event }));
  }
}

export class NoopExecutionLogger implements ExecutionLogger {
  log(): void {}
}
