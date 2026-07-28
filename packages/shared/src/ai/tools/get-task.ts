/** Tool: get_task — fetch a single task by id. */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';
import { TaskSchema } from '../../schemas/domain';

const InputSchema = z.object({ id: z.string().min(1) });
const OutputSchema = z.object({ task: TaskSchema.nullable() });

export type GetTaskArgs = z.infer<typeof InputSchema>;
export type GetTaskResult = z.infer<typeof OutputSchema>;

export const getTaskTool: Tool<GetTaskResult> = {
  name: 'get_task',
  description: 'Fetch a single task by its id.',
  permission: 'read',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  examples: ['get_task({ id: "abc123" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<GetTaskResult> {
    const { id } = args as GetTaskArgs;
    const task = await ctx.service.getTask(ctx.userId, id);
    return { task };
  },
};
