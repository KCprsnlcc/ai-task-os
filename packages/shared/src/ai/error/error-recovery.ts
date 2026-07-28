/**
 * ErrorRecovery
 *
 * Single concern: decide what to do when a tool execution or LLM call fails.
 * Strategies:
 *  - retryable transient error → re-queue the call (handled by RetryManager
 *    inside the Executor; this module classifies higher-level recovery)
 *  - validation/permission failure → surface to user, do not retry
 *  - parse failure (bad JSON from model) → ask the model to correct via a
 *    tool-role error message fed back into the next turn
 *  - all tools failed in a turn → stop and report
 */

import type { ExecutionResult } from '../executor/executor';
import type { ParsedToolCall } from '../parser/response-parser';

export type RecoveryAction =
  | { kind: 'abort'; message: string }
  | { kind: 'report_and_continue'; message: string }
  | { kind: 'retry_with_feedback'; feedback: string; call: ParsedToolCall };

export class ErrorRecovery {
  classify(result: ExecutionResult, call: ParsedToolCall): RecoveryAction {
    if (result.ok) return { kind: 'report_and_continue', message: '' };

    if (result.validationErrors) {
      // Validation/permission failure: tell the model what was wrong so it can
      // correct on the next turn (max one correction attempt — the Dispatcher
      // caps retries).
      return {
        kind: 'retry_with_feedback',
        feedback: `Tool "${call.name}" failed validation: ${result.validationErrors.join('; ')}. Correct the arguments and try again, or explain why you cannot.`,
        call,
      };
    }

    // Transient/execution error: report and let the model decide.
    return {
      kind: 'report_and_continue',
      message: `Tool "${call.name}" failed: ${result.error}`,
    };
  }
}
