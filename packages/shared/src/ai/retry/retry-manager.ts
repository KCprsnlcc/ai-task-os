/**
 * RetryManager
 *
 * Single concern: retry policies with exponential backoff. The Executor uses
 * this to wrap tool execution. Retries are skipped for validation/permission
 * errors (non-retryable) and for destructive tools with maxAttempts=1.
 */

export interface RetryOptions {
  maxAttempts: number;
  backoffMs: number;
}

export class RetryManager {
  /** Returns true if the error is worth retrying (transient). */
  isRetryable(error: unknown): boolean {
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      // Network / timeout / 5xx-style errors are retryable.
      return (
        msg.includes('timeout') ||
        msg.includes('network') ||
        msg.includes('fetch') ||
        msg.includes('econnreset') ||
        msg.includes('503') ||
        msg.includes('502') ||
        msg.includes('rate limit')
      );
    }
    return false;
  }

  async withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<{ result: T; attempts: number }> {
    let attempt = 0;
    let lastError: unknown;
    while (attempt < opts.maxAttempts) {
      try {
        const result = await fn();
        return { result, attempts: attempt + 1 };
      } catch (err) {
        lastError = err;
        if (!this.isRetryable(err) || attempt === opts.maxAttempts - 1) break;
        const delay = opts.backoffMs * Math.pow(2, attempt);
        await sleep(delay);
        attempt++;
      }
    }
    throw lastError;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
