/**
 * Executor
 *
 * Single concern: run a single validated tool call end-to-end with timeout,
 * retry, progress reporting, telemetry, and best-effort rollback.
 *
 * Flow:
 *   validate → permission → progress(validated) →
 *   retry-with-timeout(execute) → progress(success|failed) →
 *   log tool call + telemetry → return structured result
 *
 * Rollback: tools that mutate state may register a compensating action. If a
 * later step in a plan fails, the Dispatcher can call `rollback()` on prior
 * executions. Tools themselves are encouraged to be idempotent; rollback is a
 * safety net, not the primary mechanism.
 */

import type {
  Tool,
  ToolContext,
  ToolCall,
  ExecutionLogger,
} from '../types';
import type { Validator, ValidationResult } from '../validator/validator';
import { RetryManager } from '../retry/retry-manager';
import { TOOL_TIMEOUT_MS, MAX_RETRIES } from '../../constants';

export interface ExecutionSuccess {
  ok: true;
  toolName: string;
  args: unknown;
  result: unknown;
  durationMs: number;
  attempts: number;
  rollback?: () => Promise<void>;
}
export interface ExecutionFailure {
  ok: false;
  toolName: string;
  args: unknown;
  error: string;
  durationMs: number;
  attempts: number;
  validationErrors?: string[];
  requiresConfirmation?: boolean;
}
export type ExecutionResult = ExecutionSuccess | ExecutionFailure;

export interface ExecutorDeps {
  validator: Validator;
  retry: RetryManager;
  logger: ExecutionLogger;
  timeoutMs?: number;
}

export class Executor {
  constructor(private readonly deps: ExecutorDeps) {}

  async execute(
    toolName: string,
    rawArgs: unknown,
    ctx: ToolContext,
    recentCalls?: Set<string>,
  ): Promise<ExecutionResult> {
    const startedAt = new Date();
    const start = Date.now();

    const validation: ValidationResult = this.deps.validator.validate(toolName, rawArgs, recentCalls);
    if (!validation.ok) {
      const durationMs = Date.now() - start;
      return {
        ok: false,
        toolName,
        args: rawArgs,
        error: validation.errors.join('; '),
        durationMs,
        attempts: 0,
        validationErrors: validation.errors,
        requiresConfirmation: validation.requiresConfirmation,
      };
    }

    const tool: Tool = validation.tool;
    const args = validation.args;
    ctx.onProgress?.({ toolName, stage: 'validated' });

    const retryOpts = tool.retry ?? { maxAttempts: MAX_RETRIES, backoffMs: 200 };
    const timeoutMs = this.deps.timeoutMs ?? TOOL_TIMEOUT_MS;

    try {
      ctx.onProgress?.({ toolName, stage: 'executing' });
      const { result, attempts } = await this.deps.retry.withRetry(
        () => withTimeout(tool.execute(args, ctx), timeoutMs),
        retryOpts,
      );
      const durationMs = Date.now() - start;
      ctx.onProgress?.({ toolName, stage: 'success' });

      await this.recordToolCall(ctx, toolName, args, result, 'success', undefined, startedAt, durationMs, attempts);

      return {
        ok: true,
        toolName,
        args,
        result,
        durationMs,
        attempts,
        rollback: buildRollback(toolName, args, ctx),
      };
    } catch (err) {
      const durationMs = Date.now() - start;
      const message = err instanceof Error ? err.message : String(err);
      ctx.onProgress?.({ toolName, stage: 'failed', message });

      await this.recordToolCall(ctx, toolName, args, undefined, 'failed', message, startedAt, durationMs, retryOpts.maxAttempts);

      return { ok: false, toolName, args, error: message, durationMs, attempts: retryOpts.maxAttempts };
    }
  }

  private async recordToolCall(
    ctx: ToolContext,
    toolName: string,
    args: unknown,
    result: unknown,
    status: ToolCall['status'],
    error: string | undefined,
    startedAt: Date,
    durationMs: number,
    retryCount: number,
  ): Promise<void> {
    const call: Omit<ToolCall, 'id'> = {
      conversationId: undefined,
      messageId: undefined,
      toolName,
      arguments: args as Record<string, unknown>,
      result,
      status,
      error,
      correlationId: ctx.correlationId,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs,
      retryCount,
    };
    try {
      await ctx.service.recordToolCall(ctx.userId, call);
    } catch {
      // Observability is best-effort; never fail a tool because logging failed.
    }
  }
}

/** Race a promise against a timeout. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tool timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Build a best-effort compensating action for a successful mutation.
 * Only the common cases are covered; unknown tools have no rollback.
 */
function buildRollback(toolName: string, args: unknown, ctx: ToolContext): (() => Promise<void>) | undefined {
  const a = args as Record<string, unknown>;
  switch (toolName) {
    case 'create_task': {
      const result = a as unknown;
      void result;
      return undefined; // would need the created id; handled by caller via result
    }
    case 'complete_task':
      return async () => {
        await ctx.service.uncompleteTask(ctx.userId, String(a.id));
      };
    case 'archive_task':
      return async () => {
        await ctx.service.restoreTask(ctx.userId, String(a.id));
      };
    case 'uncomplete_task':
      return async () => {
        await ctx.service.completeTask(ctx.userId, String(a.id));
      };
    case 'restore_task':
      return async () => {
        await ctx.service.archiveTask(ctx.userId, String(a.id));
      };
    default:
      return undefined;
  }
}
