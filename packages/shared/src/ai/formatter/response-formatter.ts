/**
 * ResponseFormatter
 *
 * Single concern: turn execution results into a concise, human-readable
 * assistant confirmation string. Keeps the model's prose if it provided a good
 * one; otherwise synthesises a confirmation from the tool results.
 */

import type { ExecutionResult } from '../executor/executor';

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
