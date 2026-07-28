/** Tool: get_tasks — list tasks with optional filtering and sorting. */

import { z } from 'zod';
import type { Tool, ToolContext, TaskQuery } from '../types';
import { TaskSchema, PrioritySchema, TaskStatusSchema, SortFieldSchema, SortDirectionSchema } from '../../schemas/domain';

const InputSchema = z.object({
  status: TaskStatusSchema.optional(),
  priority: PrioritySchema.optional(),
  categoryId: z.string().nullable().optional(),
  labels: z.array(z.string()).optional(),
  dueBefore: z.string().optional(),
  dueAfter: z.string().optional(),
  search: z.string().optional(),
  sortField: SortFieldSchema.optional(),
  sortDirection: SortDirectionSchema.optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const OutputSchema = z.object({
  tasks: z.array(TaskSchema),
  count: z.number().int(),
});

export type GetTasksArgs = z.infer<typeof InputSchema>;
export type GetTasksResult = z.infer<typeof OutputSchema>;

export const getTasksTool: Tool<GetTasksResult> = {
  name: 'get_tasks',
  description:
    'List tasks with optional filters (status, priority, category, labels, due date range, full-text search) and sorting. Use this to answer "show me...", "what is due today", etc.',
  permission: 'read',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  examples: [
    'get_tasks({ status: "active", sortField: "dueDate", sortDirection: "asc" })',
    'get_tasks({ priority: "urgent", search: "finance" })',
    'get_tasks({ dueBefore: "2026-07-29T23:59:59", status: "active" })',
  ],
  async execute(args: unknown, ctx: ToolContext): Promise<GetTasksResult> {
    const a = args as GetTasksArgs;
    const query: TaskQuery = {
      status: a.status,
      priority: a.priority,
      categoryId: a.categoryId,
      labels: a.labels,
      dueBefore: a.dueBefore,
      dueAfter: a.dueAfter,
      search: a.search,
      sortField: a.sortField,
      sortDirection: a.sortDirection,
      limit: a.limit,
    };
    const tasks = await ctx.service.getTasks(ctx.userId, query);
    return { tasks, count: tasks.length };
  },
};
