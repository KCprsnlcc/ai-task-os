/**
 * ResponseFormatter
 *
 * Single concern: turn execution results into a concise, human-readable
 * assistant confirmation string. Keeps the model's prose if it provided a good
 * one; otherwise synthesises a confirmation from the tool results.
 *
 * Safety net: if no tools ran and the model emitted a generic policy refusal
 * (e.g. "I'm unable to assist with that."), replace it with a friendly,
 * in-product message that steers the user toward task actions. This guarantees
 * a branded response regardless of how the underlying model behaves.
 */

import type { ExecutionResult } from '../executor/executor';

/** Friendly message shown when the request is outside task management. */
export const OUT_OF_SCOPE_MESSAGE =
  'I can only operate your tasks — create, organize, complete, delete, and summarize them. Try "Create a task to finish my proposal tomorrow at 3 PM" or "Delete every completed task".';

/**
 * Patterns that indicate a generic policy refusal. Kept narrow (full-phrase
 * matches) to avoid false-positives on legitimate task-related prose that
 * happens to contain the word "unable" etc.
 */
const REFUSAL_PATTERNS = [
  /i'?m unable to assist/i,
  /i cannot assist with that/i,
  /i can'?t help with that/i,
  /i won'?t help with that/i,
  /i am unable to (?:help|assist|complete|fulfill)/i,
  /i cannot (?:help|assist|complete|fulfill)/i,
  /as an? ai,? i (?:can'?t|cannot|am unable to)/i,
];

function isRefusal(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  // Only treat short, refusal-only responses as refusals. A long message that
  // happens to contain a refusal phrase elsewhere is not a pure refusal.
  if (trimmed.length > 240) return false;
  return REFUSAL_PATTERNS.some((re) => re.test(trimmed));
}

export class ResponseFormatter {
  /**
   * @param modelContent The prose the model produced alongside tool calls.
   * @param results The execution results, in call order.
   */
  format(modelContent: string, results: ExecutionResult[]): string {
    const failures = results.filter((r) => !r.ok);
    if (failures.length > 0) {
      const msgs = failures.map((f) => `- ${f.toolName}: ${f.error}`).join('\n');
      return `I ran into ${failures.length} problem(s):\n${msgs}`;
    }

    // Safety net: no tools ran and the model emitted a generic refusal. Replace
    // with the friendly in-product out-of-scope message.
    if (results.length === 0 && isRefusal(modelContent)) {
      return OUT_OF_SCOPE_MESSAGE;
    }

    // If the model already wrote a confirmation, prefer it (trimmed).
    if (modelContent.trim().length > 0) {
      return modelContent.trim();
    }

    // Otherwise synthesise a confirmation from the results.
    const lines = results.map((r) => this.summariseResult(r));
    const nonEmpty = lines.filter(Boolean);
    if (nonEmpty.length === 0) return 'Done.';
    return nonEmpty.join(' ');
  }

  private summariseResult(r: ExecutionResult): string {
    if (!r.ok) return '';
    const res = r.result as Record<string, unknown> | undefined;
    switch (r.toolName) {
      case 'create_task':
        return `Created task "${(res?.task as { title?: string })?.title ?? 'untitled'}".`;
      case 'update_task':
        return `Updated task.`;
      case 'delete_task':
        return `Deleted task.`;
      case 'complete_task':
        return `Marked task complete.`;
      case 'uncomplete_task':
        return `Marked task active.`;
      case 'archive_task':
        return `Archived task.`;
      case 'restore_task':
        return `Restored task.`;
      case 'duplicate_task':
        return `Duplicated task.`;
      case 'bulk_create':
        return `Created ${(res?.created as number) ?? 0} task(s).`;
      case 'bulk_complete':
        return `Marked ${(res?.updated as number) ?? 0} task(s) complete.`;
      case 'bulk_delete':
        return `Deleted ${(res?.deleted as number) ?? 0} task(s).`;
      case 'bulk_archive':
        return `Archived ${(res?.updated as number) ?? 0} task(s).`;
      case 'bulk_assign_labels':
        return `Labelled ${(res?.updated as number) ?? 0} task(s).`;
      case 'bulk_change_category':
        return `Moved ${(res?.updated as number) ?? 0} task(s) to a new category.`;
      case 'bulk_change_priority':
        return `Changed priority on ${(res?.updated as number) ?? 0} task(s).`;
      default:
        // Read/analysis tools: the model is expected to narrate; return empty.
        return '';
    }
  }
}
