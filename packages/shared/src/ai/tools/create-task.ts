/**
 * Tool: create_task
 *
 * Creates a single task. The LLM is expected to parse natural-language dates
 * ("tomorrow at 3 PM") into ISO 8601 before calling this tool — the harness
 * prompt instructs it to do so.
 */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';
import { TaskCreateInputSchema, TaskSchema } from '../../schemas/domain';

const InputSchema = TaskCreateInputSchema;
const OutputSchema = z.object({
  task: TaskSchema,
  created: z.literal(true),
});

export type CreateTaskArgs = z.infer<typeof InputSchema>;
export type CreateTaskResult = z.infer<typeof OutputSchema>;

export const createTaskTool: Tool<CreateTaskResult> = {
  name: 'create_task',
  description:
    'Create a new task. Parse natural-language due dates into ISO 8601 (e.g. "tomorrow 3 PM" -> 2026-07-29T15:00:00). Use priority "urgent"|"high"|"medium"|"low".',
  permission: 'write',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  examples: [
    'create_task({ title: "Finish proposal", priority: "high", dueDate: "2026-07-29T15:00:00" })',
    'create_task({ title: "Morning routine", labels: ["personal"] })',
  ],
  retry: { maxAttempts: 2, backoffMs: 200 },
  async execute(args: unknown, ctx: ToolContext): Promise<CreateTaskResult> {
    const input = args as CreateTaskArgs;
    const task = await ctx.service.createTask(ctx.userId, input);
    return { task, created: true };
  },
};
