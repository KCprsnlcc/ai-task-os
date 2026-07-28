/**
 * Validator
 *
 * Single concern: validate tool arguments before execution. Combines:
 *  - Zod schema validation (structural)
 *  - Permission check (delegated to PermissionManager)
 *  - Basic sanitization (trim strings, drop unknown keys handled by Zod)
 *  - Duplicate-prevention hint (caller-supplied via `recentCalls`)
 *
 * Returns either the parsed, typed args or a structured validation error.
 */

import type { PermissionManager, Tool } from '../types';
import type { ToolRegistry } from '../registry/tool-registry';

export interface ValidationSuccess {
  ok: true;
  tool: Tool;
  args: unknown;
  requiresConfirmation?: boolean;
}
export interface ValidationFailure {
  ok: false;
  toolName: string;
  errors: string[];
  requiresConfirmation?: boolean;
}
export type ValidationResult = ValidationSuccess | ValidationFailure;

export class Validator {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly permissions: PermissionManager,
  ) {}

  validate(toolName: string, rawArgs: unknown, recentCalls?: Set<string>): ValidationResult {
    const tool = this.registry.get(toolName);
    if (!tool) {
      return { ok: false, toolName, errors: [`Unknown tool: ${toolName}`] };
    }

    // Parse with Zod. `safeParse` avoids throwing on bad input.
    const parsed = tool.inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      const errors = parsed.error.issues.map(
        (i) => `${i.path.join('.') || '(root)'}: ${i.message}`,
      );
      return { ok: false, toolName, errors };
    }

    // Permission gate.
    const decision = this.permissions.canExecute(tool, parsed.data);
    if (!decision.allowed) {
      return {
        ok: false,
        toolName,
        errors: [decision.reason ?? 'Permission denied.'],
        requiresConfirmation: decision.requiresConfirmation,
      };
    }

    // Lightweight duplicate prevention: same tool + serialised *raw* args
    // within a single turn. Callers pass a Set of `toolName:jsonArgs` keys
    // built from the raw (pre-default) arguments, matching the dispatcher.
    const key = `${toolName}:${JSON.stringify(rawArgs)}`;
    if (recentCalls?.has(key)) {
      return { ok: false, toolName, errors: ['Duplicate tool call within the same turn.'] };
    }

    return {
      ok: true,
      tool,
      args: parsed.data,
      requiresConfirmation: decision.requiresConfirmation,
    };
  }
}
