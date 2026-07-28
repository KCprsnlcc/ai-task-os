/**
 * Tool index — exports every tool and a default registry list.
 *
 * To add a new tool: implement the `Tool` interface in a new file, export it
 * here, and add it to `allTools`. The ToolRegistry picks it up automatically.
 */

import type { Tool } from '../types';
import { createTaskTool } from './create-task';
import { getTaskTool } from './get-task';
import { getTasksTool } from './get-tasks';
import { updateTaskTool } from './update-task';
import { deleteTaskTool } from './delete-task';
import {
  completeTaskTool,
  uncompleteTaskTool,
  archiveTaskTool,
  restoreTaskTool,
  duplicateTaskTool,
} from './lifecycle';
import {
  bulkCreateTool,
  bulkCompleteTool,
  bulkDeleteTool,
  bulkArchiveTool,
  bulkAssignLabelsTool,
  bulkChangeCategoryTool,
  bulkChangePriorityTool,
} from './bulk';
import {
  searchTasksTool,
  filterTasksTool,
  sortTasksTool,
  summarizeTasksTool,
  scheduleTasksTool,
  suggestPrioritiesTool,
  estimateDurationTool,
} from './analysis';

export * from './create-task';
export * from './get-task';
export * from './get-tasks';
export * from './update-task';
export * from './delete-task';
export * from './lifecycle';
export * from './bulk';
export * from './analysis';

/** The complete set of built-in tools, in registration order. */
export const allTools: Tool[] = [
  createTaskTool,
  getTaskTool,
  getTasksTool,
  updateTaskTool,
  deleteTaskTool,
  completeTaskTool,
  uncompleteTaskTool,
  archiveTaskTool,
  restoreTaskTool,
  duplicateTaskTool,
  bulkCreateTool,
  bulkCompleteTool,
  bulkDeleteTool,
  bulkArchiveTool,
  bulkAssignLabelsTool,
  bulkChangeCategoryTool,
  bulkChangePriorityTool,
  searchTasksTool,
  filterTasksTool,
  sortTasksTool,
  summarizeTasksTool,
  scheduleTasksTool,
  suggestPrioritiesTool,
  estimateDurationTool,
];
