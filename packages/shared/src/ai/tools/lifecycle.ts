/** Tools: complete_task, uncomplete_task, archive_task, restore_task, duplicate_task. */

import { z } from 'zod';
import type { Tool, ToolContext } from '../types';
import { TaskSchema } from '../../schemas/domain';

const IdSchema = z.object({ id: z.string().min(1) });
const TaskResultSchema = z.object({ task: TaskSchema });

export type IdArgs = z.infer<typeof IdSchema>;
export type TaskResult = z.infer<typeof TaskResultSchema>;

export const completeTaskTool: Tool<TaskResult> = {
  name: 'complete_task',
  description: 'Mark a single task as completed (sets completedAt).',
  permission: 'write',
  inputSchema: IdSchema,
  outputSchema: TaskResultSchema,
  examples: ['complete_task({ id: "abc" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<TaskResult> {
    const { id } = args as IdArgs;
    const task = await ctx.service.completeTask(ctx.userId, id);
    return { task };
  },
};

export const uncompleteTaskTool: Tool<TaskResult> = {
  name: 'uncomplete_task',
  description: 'Revert a completed task back to active (clears completedAt).',
  permission: 'write',
  inputSchema: IdSchema,
  outputSchema: TaskResultSchema,
  examples: ['uncomplete_task({ id: "abc" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<TaskResult> {
    const { id } = args as IdArgs;
    const task = await ctx.service.uncompleteTask(ctx.userId, id);
    return { task };
  },
};

export const archiveTaskTool: Tool<TaskResult> = {
  name: 'archive_task',
  description: 'Archive a single task (sets status "archived", archivedAt). Reversible via restore_task.',
  permission: 'write',
  inputSchema: IdSchema,
  outputSchema: TaskResultSchema,
  examples: ['archive_task({ id: "abc" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<TaskResult> {
    const { id } = args as IdArgs;
    const task = await ctx.service.archiveTask(ctx.userId, id);
    return { task };
  },
};

export const restoreTaskTool: Tool<TaskResult> = {
  name: 'restore_task',
  description: 'Restore an archived task back to active.',
  permission: 'write',
  inputSchema: IdSchema,
  outputSchema: TaskResultSchema,
  examples: ['restore_task({ id: "abc" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<TaskResult> {
    const { id } = args as IdArgs;
    const task = await ctx.service.restoreTask(ctx.userId, id);
    return { task };
  },
};

export const duplicateTaskTool: Tool<TaskResult> = {
  name: 'duplicate_task',
  description: 'Create a copy of an existing task with title prefixed "Copy of". Returns the new task.',
  permission: 'write',
  inputSchema: IdSchema,
  outputSchema: TaskResultSchema,
  examples: ['duplicate_task({ id: "abc" })'],
  async execute(args: unknown, ctx: ToolContext): Promise<TaskResult> {
    const { id } = args as IdArgs;
    const task = await ctx.service.duplicateTask(ctx.userId, id);
    return { task };
  },
};
