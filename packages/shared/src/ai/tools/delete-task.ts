/** Tool: delete_task — permanently delete a task (destructive). */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';

const InputSchema = z.object({ id: z.string().min(1) });
const OutputSchema = z.object({ id: z.string(), deleted: z.literal(true) });

export type DeleteTaskArgs = z.infer<typeof InputSchema>;
export type DeleteTaskResult = z.infer<typeof OutputSchema>;

export const deleteTaskTool: Tool<DeleteTaskResult> = {
  name: 'delete_task',
  description:
    'Permanently delete a single task by id. This is irreversible. Prefer archive_task for reversible removal. Requires confirmation unless the policy allows destructive ops.',
  permission: 'destructive',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  examples: ['delete_task({ id: "abc" })'],
  retry: { maxAttempts: 1, backoffMs: 0 },
  async execute(args: unknown, ctx: ToolContext): Promise<DeleteTaskResult> {
    const { id } = args as DeleteTaskArgs;
    await ctx.service.deleteTask(ctx.userId, id);
    return { id, deleted: true };
  },
};
