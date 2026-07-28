/** Tool: update_task — patch an existing task's fields. */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';
import { TaskUpdateInputSchema, TaskSchema } from '../../schemas/domain';

const InputSchema = TaskUpdateInputSchema;
const OutputSchema = z.object({ task: TaskSchema, updated: z.literal(true) });

export type UpdateTaskArgs = z.infer<typeof InputSchema>;
export type UpdateTaskResult = z.infer<typeof OutputSchema>;

export const updateTaskTool: Tool<UpdateTaskResult> = {
  name: 'update_task',
  description:
    'Update fields on an existing task (title, description, notes, priority, status, categoryId, labels, dueDate, reminderAt, estimatedMinutes, order). Only provided fields are changed. Use to reschedule, reprioritise, recategorise, or relabel a single task.',
  permission: 'write',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  examples: [
    'update_task({ id: "abc", dueDate: "2026-08-01T17:00:00" })',
    'update_task({ id: "abc", priority: "urgent", labels: ["work","q3"] })',
  ],
  retry: { maxAttempts: 2, backoffMs: 200 },
  async execute(args: unknown, ctx: ToolContext): Promise<UpdateTaskResult> {
    const input = args as UpdateTaskArgs;
    const task = await ctx.service.updateTask(ctx.userId, input);
    return { task, updated: true };
  },
};
