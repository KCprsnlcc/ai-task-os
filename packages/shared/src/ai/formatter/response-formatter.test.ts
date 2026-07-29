import { describe, it, expect } from 'vitest';
import { ResponseFormatter, OUT_OF_SCOPE_MESSAGE } from './response-formatter';
import type { ExecutionResult } from '../executor/executor';

const formatter = new ResponseFormatter();

function okResult(toolName: string, result: unknown): ExecutionResult {
  return {
    ok: true,
    toolName,
    args: {},
    result,
    durationMs: 1,
    attempts: 1,
  };
}

function failResult(toolName: string, error: string): ExecutionResult {
  return {
    ok: false,
    toolName,
    args: {},
    error,
    durationMs: 1,
    attempts: 1,
  };
}

describe('ResponseFormatter', () => {
  describe('refusal safety net', () => {
    it('replaces "I\'m unable to assist with that." with the friendly out-of-scope message', () => {
      const out = formatter.format("I'm unable to assist with that.", []);
      expect(out).toBe(OUT_OF_SCOPE_MESSAGE);
      expect(/unable to assist/i.test(out)).toBe(false);
    });

    it('replaces "I can\'t help with that." with the friendly message', () => {
      const out = formatter.format("I can't help with that.", []);
      expect(out).toBe(OUT_OF_SCOPE_MESSAGE);
    });

    it('replaces "As an AI, I cannot..." with the friendly message', () => {
      const out = formatter.format('As an AI, I cannot build a full application for you.', []);
      expect(out).toBe(OUT_OF_SCOPE_MESSAGE);
    });

    it('does NOT treat a long message containing "unable" as a refusal', () => {
      const long =
        'I was unable to complete task A because of a missing dependency, but I did finish tasks B and C. ' +
        'x'.repeat(260);
      const out = formatter.format(long, []);
      expect(out).toBe(long.trim());
      expect(out).not.toBe(OUT_OF_SCOPE_MESSAGE);
    });

    it('does NOT replace a refusal if tools ran (model may explain a failure)', () => {
      const out = formatter.format("I'm unable to assist with that.", [
        okResult('create_task', { task: { title: 'X' } }),
      ]);
      // When tools ran, the formatter keeps model prose or synthesises a
      // confirmation — it must not swap in the out-of-scope message.
      expect(out).not.toBe(OUT_OF_SCOPE_MESSAGE);
    });
  });

  describe('normal confirmations', () => {
    it('keeps the model prose when present and no failures', () => {
      const out = formatter.format('Created task "Write proposal".', [
        okResult('create_task', { task: { title: 'Write proposal' } }),
      ]);
      expect(out).toBe('Created task "Write proposal".');
    });

    it('synthesises a confirmation when the model produced no prose', () => {
      const out = formatter.format('', [okResult('create_task', { task: { title: 'X' } })]);
      expect(out).toContain('Created task "X"');
    });

    it('returns "Done." when there are no results and no prose', () => {
      const out = formatter.format('', []);
      expect(out).toBe('Done.');
    });

    it('synthesises a bulk_create confirmation with the task count', () => {
      const out = formatter.format('', [okResult('bulk_create', { created: 15, tasks: [] })]);
      expect(out).toContain('Created 15 task(s)');
    });
  });

  describe('failures', () => {
    it('surfaces a failure summary when any tool failed', () => {
      const out = formatter.format('Done.', [failResult('delete_task', 'not found')]);
      expect(out).toContain('1 problem');
      expect(out).toContain('delete_task: not found');
    });
  });
});
