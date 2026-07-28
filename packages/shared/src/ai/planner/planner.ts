/**
 * Planner
 *
 * Single concern: decompose a complex request into an ordered set of tool-call
 * steps, respecting a dependency graph (DAG). Steps with no unmet dependencies
 * may run in parallel; steps that depend on others run after them.
 *
 * Two modes:
 *  - `planFromSteps`: caller (or model) supplies an explicit plan with
 *    dependencies. The Planner executes it in topological order, threading
 *    outputs of upstream steps into downstream arguments via `dependsOn` +
 *    `mapOutput`.
 *  - The Dispatcher's primary path is the agentic loop (model emits tool calls
 *    turn by turn). The Planner is used when a request is explicitly multi-step
 *    and the model emits a structured plan rather than immediate tool calls.
 */

import type { ToolContext } from '../types';
import type { Executor, ExecutionResult } from '../executor/executor';

export interface PlanStep {
  id: string;
  toolName: string;
  arguments: Record<string, unknown> | ((prior: Record<string, ExecutionResult>) => Record<string, unknown>);
  /** ids of steps that must complete before this one. */
  dependsOn?: string[];
  /** If false, a failure aborts the whole plan (default true aborts). */
  continueOnFailure?: boolean;
}

export interface PlanResult {
  results: Record<string, ExecutionResult>;
  aborted: boolean;
  abortReason?: string;
}

export class Planner {
  constructor(private readonly executor: Executor) {}

  async executePlan(steps: PlanStep[], ctx: ToolContext): Promise<PlanResult> {
    const order = topoSort(steps);
    const results: Record<string, ExecutionResult> = {};
    let aborted = false;
    let abortReason: string | undefined;

    for (const stepId of order) {
      const step = steps.find((s) => s.id === stepId)!;
      if (aborted) {
        break;
      }
      const args =
        typeof step.arguments === 'function' ? step.arguments(results) : step.arguments;
      const result = await this.executor.execute(step.toolName, args, ctx);
      results[step.id] = result;
      if (!result.ok && !step.continueOnFailure) {
        aborted = true;
        abortReason = `Step "${step.id}" failed: ${result.error}`;
        break;
      }
    }

    return { results, aborted, abortReason };
  }
}

/** Topological sort of plan steps; throws on cycles. */
export function topoSort(steps: PlanStep[]): string[] {
  const ids = new Set(steps.map((s) => s.id));
  for (const s of steps) {
    for (const dep of s.dependsOn ?? []) {
      if (!ids.has(dep)) throw new Error(`Step "${s.id}" depends on unknown step "${dep}"`);
    }
  }
  const sorted: string[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`Dependency cycle detected at step "${id}"`);
    visiting.add(id);
    const step = steps.find((s) => s.id === id)!;
    for (const dep of step.dependsOn ?? []) visit(dep);
    visiting.delete(id);
    visited.add(id);
    sorted.push(id);
  };
  for (const s of steps) visit(s.id);
  return sorted;
}
