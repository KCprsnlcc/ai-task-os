/** Bulk operation tools: create, complete, delete, archive, assign labels, change category/priority. */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';
import { PrioritySchema, TaskCreateInputSchema, TaskSchema } from '../../schemas/domain';

const IdsSchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) });
const CountResultSchema = z.object({ updated: z.number().int().nonnegative() });
const DeletedResultSchema = z.object({ deleted: z.number().int().nonnegative() });

export type IdsArgs = z.infer<typeof IdsSchema>;

// ─── Bulk create ─────────────────────────────────────────────────────────────

const BulkCreateInputSchema = z.object({
  tasks: z.array(TaskCreateInputSchema).min(1).max(50),
});
const BulkCreateResultSchema = z.object({
  created: z.number().int().nonnegative(),
  tasks: z.array(TaskSchema),
});

export type BulkCreateArgs = z.infer<typeof BulkCreateInputSchema>;
export type BulkCreateResult = z.infer<typeof BulkCreateResultSchema>;

export const bulkCreateTool: Tool<BulkCreateResult> = {
  name: 'bulk_create',
  description:
    'Create multiple tasks at once (up to 50). Use this when the user asks for a roadmap, plan, breakdown, or any multi-task creation. Each task object has the same fields as create_task (title, priority, dueDate, labels, description, etc.).',
  permission: 'bulk',
  inputSchema: BulkCreateInputSchema,
  outputSchema: BulkCreateResultSchema,
  examples: [
    'bulk_create({ tasks: [{ title: "Set up repo", priority: "high" }, { title: "Configure CI/CD", priority: "medium" }] })',
    'bulk_create({ tasks: [{ title: "Design DB schema", description: "Users, projects, tasks tables", priority: "urgent", labels: ["database"] }] })',
  ],
  retry: { maxAttempts: 2, backoffMs: 300 },
  async execute(args: unknown, ctx: ToolContext): Promise<BulkCreateResult> {
    const { tasks: inputs } = args as BulkCreateArgs;
    return ctx.service.bulkCreate(ctx.userId, inputs);
  },
};

export const bulkCompleteTool: Tool<z.infer<typeof CountResultSchema>> = {
  name: 'bulk_complete',
  description: 'Mark multiple tasks as completed by id. Use after get_tasks to collect ids.',
  permission: 'bulk',
  inputSchema: IdsSchema,
  outputSchema: CountResultSchema,
  examples: ['bulk_complete({ ids: ["a","b","c"] })'],
  retry: { maxAttempts: 2, backoffMs: 300 },
  async execute(args: unknown, ctx: ToolContext) {
    const { ids } = args as IdsArgs;
    return ctx.service.bulkComplete(ctx.userId, ids);
  },
};

export const bulkDeleteTool: Tool<z.infer<typeof DeletedResultSchema>> = {
  name: 'bulk_delete',
  description:
    'Permanently delete multiple tasks by id. Irreversible. Requires confirmation unless policy allows destructive ops.',
  permission: 'destructive',
  inputSchema: IdsSchema,
  outputSchema: DeletedResultSchema,
  examples: ['bulk_delete({ ids: ["a","b"] })'],
  retry: { maxAttempts: 1, backoffMs: 0 },
  async execute(args: unknown, ctx: ToolContext) {
    const { ids } = args as IdsArgs;
    return ctx.service.bulkDelete(ctx.userId, ids);
  },
};

export const bulkArchiveTool: Tool<z.infer<typeof CountResultSchema>> = {
  name: 'bulk_archive',
  description: 'Archive multiple tasks by id. Reversible via restore_task.',
  permission: 'bulk',
  inputSchema: IdsSchema,
  outputSchema: CountResultSchema,
  examples: ['bulk_archive({ ids: ["a","b"] })'],
  retry: { maxAttempts: 2, backoffMs: 300 },
  async execute(args: unknown, ctx: ToolContext) {
    const { ids } = args as IdsArgs;
    return ctx.service.bulkArchive(ctx.userId, ids);
  },
};

const LabelsInputSchema = IdsSchema.extend({ labels: z.array(z.string().min(1)).min(1) });
export const bulkAssignLabelsTool: Tool<z.infer<typeof CountResultSchema>> = {
  name: 'bulk_assign_labels',
  description: 'Assign labels to multiple tasks by id.',
  permission: 'bulk',
  inputSchema: LabelsInputSchema,
  outputSchema: CountResultSchema,
  examples: ['bulk_assign_labels({ ids: ["a","b"], labels: ["finance"] })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { ids, labels } = args as z.infer<typeof LabelsInputSchema>;
    return ctx.service.bulkAssignLabels(ctx.userId, ids, labels);
  },
};

const CategoryInputSchema = IdsSchema.extend({ categoryId: z.string().nullable() });
export const bulkChangeCategoryTool: Tool<z.infer<typeof CountResultSchema>> = {
  name: 'bulk_change_category',
  description: 'Move multiple tasks into a category (pass null to clear).',
  permission: 'bulk',
  inputSchema: CategoryInputSchema,
  outputSchema: CountResultSchema,
  examples: ['bulk_change_category({ ids: ["a","b"], categoryId: "work" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { ids, categoryId } = args as z.infer<typeof CategoryInputSchema>;
    return ctx.service.bulkChangeCategory(ctx.userId, ids, categoryId);
  },
};

const PriorityInputSchema = IdsSchema.extend({ priority: PrioritySchema });
export const bulkChangePriorityTool: Tool<z.infer<typeof CountResultSchema>> = {
  name: 'bulk_change_priority',
  description: 'Change the priority of multiple tasks.',
  permission: 'bulk',
  inputSchema: PriorityInputSchema,
  outputSchema: CountResultSchema,
  examples: ['bulk_change_priority({ ids: ["a","b"], priority: "urgent" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { ids, priority } = args as z.infer<typeof PriorityInputSchema>;
    return ctx.service.bulkChangePriority(ctx.userId, ids, priority);
  },
};
