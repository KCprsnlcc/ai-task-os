/**
 * PermissionManager
 *
 * Single concern: decide whether a tool+args may execute under the current
 * policy. Does NOT execute tools. Returns a decision that may require user
 * confirmation for destructive / large bulk operations.
 */

import type { PermissionManager, PermissionDecision, PermissionPolicy, Tool } from '../types';

export class DefaultPermissionManager implements PermissionManager {
  constructor(public policy: PermissionPolicy) {}

  canExecute(tool: Tool, args: unknown): PermissionDecision {
    if (tool.permission === 'destructive' && !this.policy.allowDestructive) {
      return {
        allowed: false,
        requiresConfirmation: true,
        reason: `Destructive tool "${tool.name}" requires confirmation.`,
      };
    }
    if (tool.permission === 'destructive' && this.policy.allowDestructive) {
      return { allowed: true, requiresConfirmation: true, reason: 'Destructive op; auto-confirmed by policy.' };
    }
    if (tool.permission === 'bulk' && !this.policy.allowBulk) {
      return { allowed: false, reason: 'Bulk operations are disabled in the current policy.' };
    }
    if (tool.permission === 'bulk') {
      const ids = (args as { ids?: unknown[] })?.ids;
      const count = Array.isArray(ids) ? ids.length : 0;
      if (count > this.policy.bulkMaxEntities) {
        return {
          allowed: false,
          requiresConfirmation: true,
          reason: `Bulk op affects ${count} entities (max ${this.policy.bulkMaxEntities}); confirmation required.`,
        };
      }
    }
    return { allowed: true };
  }
}

export const defaultPolicy: PermissionPolicy = {
  allowDestructive: false,
  allowBulk: true,
  bulkMaxEntities: 100,
};
