/**
 * AI-oriented read/analysis tools: search_tasks, filter_tasks, sort_tasks,
 * summarize_tasks, schedule_tasks, suggest_priorities, estimate_duration.
 *
 * These are higher-level than the raw CRUD tools. They compose TaskService
 * reads and return structured, LLM-friendly summaries. They never mutate state
 * (all `read` permission) except schedule_tasks which proposes updates but
 * delegates actual writes back through update_task — keeping mutation authority
 * in a single place.
 */

import { z } from 'zod';
import type { Tool, ToolContext, TaskQuery } from '../types';
import {
  TaskSchema,
  PrioritySchema,
  SortFieldSchema,
  SortDirectionSchema,
  AnalyticsSchema,
} from '../../schemas/domain';
import { PRIORITY_WEIGHT } from '../../constants';

// ─── search_tasks ────────────────────────────────────────────────────────────

const SearchInput = z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(100).optional() });
const SearchOutput = z.object({ tasks: z.array(TaskSchema), count: z.number().int() });

export const searchTasksTool: Tool<z.infer<typeof SearchOutput>> = {
  name: 'search_tasks',
  description:
    'Full-text search across task titles, descriptions, and notes. Use for "find my finance tasks", "show anything about the proposal".',
  permission: 'read',
  inputSchema: SearchInput,
  outputSchema: SearchOutput,
  examples: ['search_tasks({ query: "proposal" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { query, limit } = args as z.infer<typeof SearchInput>;
    const tasks = await ctx.service.getTasks(ctx.userId, { search: query, limit });
    return { tasks, count: tasks.length };
  },
};

// ─── filter_tasks ────────────────────────────────────────────────────────────

const FilterInput = z.object({
  status: z.enum(['active', 'completed', 'archived']).optional(),
  priority: PrioritySchema.optional(),
  labels: z.array(z.string()).optional(),
  categoryId: z.string().nullable().optional(),
  dueBefore: z.string().optional(),
  dueAfter: z.string().optional(),
});
const FilterOutput = z.object({ tasks: z.array(TaskSchema), count: z.number().int() });

export const filterTasksTool: Tool<z.infer<typeof FilterOutput>> = {
  name: 'filter_tasks',
  description:
    'Filter tasks by status, priority, labels, category, or due-date range. Returns matching tasks. Combine with sort_tasks for ordering.',
  permission: 'read',
  inputSchema: FilterInput,
  outputSchema: FilterOutput,
  examples: ['filter_tasks({ status: "active", priority: "urgent" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const a = args as z.infer<typeof FilterInput>;
    const query: TaskQuery = { ...a };
    const tasks = await ctx.service.getTasks(ctx.userId, query);
    return { tasks, count: tasks.length };
  },
};

// ─── sort_tasks ──────────────────────────────────────────────────────────────

const SortInput = z.object({
  ids: z.array(z.string().min(1)).optional(),
  sortField: SortFieldSchema,
  sortDirection: SortDirectionSchema.default('asc'),
});
const SortOutput = z.object({ tasks: z.array(TaskSchema), sortField: SortFieldSchema, sortDirection: SortDirectionSchema });

export const sortTasksTool: Tool<z.infer<typeof SortOutput>> = {
  name: 'sort_tasks',
  description:
    'Return tasks sorted by dueDate, priority, title, createdAt, or updatedAt. Optionally restrict to a set of ids. Does not persist ordering.',
  permission: 'read',
  inputSchema: SortInput,
  outputSchema: SortOutput,
  examples: ['sort_tasks({ sortField: "priority", sortDirection: "desc" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { ids, sortField, sortDirection } = args as z.infer<typeof SortInput>;
    const all = await ctx.service.getTasks(ctx.userId, { sortField, sortDirection, limit: 500 });
    let tasks = ids ? all.filter((t) => ids.includes(t.id)) : all;
    tasks = [...tasks].sort((a, b) => compareTasks(a, b, sortField, sortDirection));
    return { tasks, sortField, sortDirection };
  },
};

function compareTasks(a: { dueDate?: string | null; priority: string; title: string; createdAt: string; updatedAt: string }, b: typeof a, field: string, dir: string): number {
  let cmp = 0;
  switch (field) {
    case 'dueDate':
      cmp = nullableDateCmp(a.dueDate, b.dueDate);
      break;
    case 'priority':
      cmp =
        (PRIORITY_WEIGHT[a.priority as keyof typeof PRIORITY_WEIGHT] ?? 0) -
        (PRIORITY_WEIGHT[b.priority as keyof typeof PRIORITY_WEIGHT] ?? 0);
      break;
    case 'title':
      cmp = a.title.localeCompare(b.title);
      break;
    case 'createdAt':
      cmp = a.createdAt.localeCompare(b.createdAt);
      break;
    case 'updatedAt':
      cmp = a.updatedAt.localeCompare(b.updatedAt);
      break;
  }
  return dir === 'desc' ? -cmp : cmp;
}

function nullableDateCmp(a?: string | null, b?: string | null): number {
  if (!a && !b) return 0;
  if (!a) return 1; // no due date sorts last when ascending
  if (!b) return -1;
  return a.localeCompare(b);
}

// ─── summarize_tasks ─────────────────────────────────────────────────────────

const SummarizeInput = z.object({
  scope: z.enum(['today', 'this_week', 'this_month', 'all', 'overdue']).default('this_week'),
});
const SummarizeOutput = z.object({
  scope: z.string(),
  total: z.number().int(),
  completed: z.number().int(),
  active: z.number().int(),
  overdue: z.number().int(),
  byPriority: z.record(z.number()),
  summary: z.string(),
  analytics: AnalyticsSchema.optional(),
});

export const summarizeTasksTool: Tool<z.infer<typeof SummarizeOutput>> = {
  name: 'summarize_tasks',
  description:
    'Summarise tasks within a scope (today, this_week, this_month, all, overdue). Returns counts, completion breakdown, and a human-readable summary the assistant can present.',
  permission: 'read',
  inputSchema: SummarizeInput,
  outputSchema: SummarizeOutput,
  examples: ['summarize_tasks({ scope: "this_week" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { scope } = args as z.infer<typeof SummarizeInput>;
    const now = new Date();
    const range = scopeRange(scope, now);
    const tasks = await ctx.service.getTasks(ctx.userId, {
      dueAfter: range.start,
      dueBefore: range.end,
      limit: 500,
    });
    const allActive = scope === 'overdue' ? tasks : await ctx.service.getTasks(ctx.userId, { status: 'active', limit: 500 });
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const active = tasks.filter((t) => t.status === 'active').length;
    const overdue = allActive.filter(
      (t) => t.dueDate && new Date(t.dueDate).getTime() < now.getTime(),
    ).length;
    const byPriority: Record<string, number> = { urgent: 0, high: 0, medium: 0, low: 0 };
    for (const t of tasks) byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1;
    const analytics = await ctx.service.getAnalytics(ctx.userId).catch(() => undefined);
    const summary = `For ${scope}: ${tasks.length} tasks total, ${active} active, ${completed} completed, ${overdue} overdue. Priority breakdown — urgent: ${byPriority.urgent}, high: ${byPriority.high}, medium: ${byPriority.medium}, low: ${byPriority.low}.`;
    return { scope, total: tasks.length, completed, active, overdue, byPriority, summary, analytics };
  },
};

function scopeRange(scope: string, now: Date): { start?: string; end?: string } {
  if (scope === 'all') return {};
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  if (scope === 'today') return { start: startOfDay.toISOString(), end: endOfDay.toISOString() };
  if (scope === 'overdue') return { end: startOfDay.toISOString() };
  if (scope === 'this_week') {
    const day = (now.getDay() + 6) % 7; // Monday=0
    const start = new Date(startOfDay);
    start.setDate(start.getDate() - day);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    end.setHours(23, 59, 59, 999);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  if (scope === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  return {};
}

// ─── schedule_tasks ──────────────────────────────────────────────────────────

const ScheduleInput = z.object({
  /** Target weekday to move unfinished/due-today tasks onto (ISO date). */
  targetDate: z.string(),
  scope: z.enum(['due_today', 'overdue', 'all_active']).default('due_today'),
});
const ScheduleOutput = z.object({
  proposed: z.array(z.object({ id: z.string(), title: z.string(), newDueDate: z.string() })),
  message: z.string(),
});

export const scheduleTasksTool: Tool<z.infer<typeof ScheduleOutput>> = {
  name: 'schedule_tasks',
  description:
    'Propose rescheduling a scope of tasks (due_today, overdue, all_active) onto a target date. Returns the proposed plan; the assistant should then call update_task for each to apply it. Does NOT mutate directly.',
  permission: 'read',
  inputSchema: ScheduleInput,
  outputSchema: ScheduleOutput,
  examples: ['schedule_tasks({ scope: "due_today", targetDate: "2026-08-01" })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { targetDate, scope } = args as z.infer<typeof ScheduleInput>;
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);
    let tasks: { id: string; title: string; dueDate?: string | null }[];
    if (scope === 'all_active') {
      tasks = await ctx.service.getTasks(ctx.userId, { status: 'active', limit: 500 });
    } else if (scope === 'overdue') {
      tasks = await ctx.service.getTasks(ctx.userId, { status: 'active', dueBefore: startOfDay.toISOString(), limit: 500 });
    } else {
      tasks = await ctx.service.getTasks(ctx.userId, { status: 'active', dueAfter: startOfDay.toISOString(), dueBefore: endOfDay.toISOString(), limit: 500 });
    }
    const target = new Date(targetDate);
    const newDue = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 17, 0, 0, 0).toISOString();
    const proposed = tasks.map((t) => ({ id: t.id, title: t.title, newDueDate: newDue }));
    return {
      proposed,
      message: `Proposed moving ${proposed.length} task(s) to ${targetDate}. Call update_task for each to apply.`,
    };
  },
};

// ─── suggest_priorities ──────────────────────────────────────────────────────

const SuggestInput = z.object({ limit: z.number().int().min(1).max(50).default(10) });
const SuggestOutput = z.object({
  suggestions: z.array(z.object({ id: z.string(), title: z.string(), currentPriority: PrioritySchema, suggestedPriority: PrioritySchema, reason: z.string() })),
});

export const suggestPrioritiesTool: Tool<z.infer<typeof SuggestOutput>> = {
  name: 'suggest_priorities',
  description:
    'Suggest priority changes for active tasks based on due-date urgency. Returns suggestions only; the assistant calls update_task/bulk_change_priority to apply.',
  permission: 'read',
  inputSchema: SuggestInput,
  outputSchema: SuggestOutput,
  examples: ['suggest_priorities({ limit: 10 })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { limit } = args as z.infer<typeof SuggestInput>;
    const tasks = await ctx.service.getTasks(ctx.userId, { status: 'active', sortField: 'dueDate', sortDirection: 'asc', limit });
    const now = Date.now();
    const suggestions = tasks.map((t) => {
      const due = t.dueDate ? new Date(t.dueDate).getTime() : null;
      let suggested: 'low' | 'medium' | 'high' | 'urgent' = t.priority;
      let reason = 'No due date; priority unchanged.';
      if (due !== null) {
        const hoursLeft = (due - now) / 3_600_000;
        if (hoursLeft < 0) {
          suggested = 'urgent';
          reason = 'Overdue; suggest urgent.';
        } else if (hoursLeft < 24) {
          suggested = 'high';
          reason = 'Due within 24h; suggest high.';
        } else if (hoursLeft < 72) {
          suggested = 'medium';
          reason = 'Due within 3 days; suggest medium.';
        } else {
          suggested = 'low';
          reason = 'Due later; suggest low.';
        }
      }
      return { id: t.id, title: t.title, currentPriority: t.priority, suggestedPriority: suggested, reason };
    });
    return { suggestions };
  },
};

// ─── estimate_duration ───────────────────────────────────────────────────────

const EstimateInput = z.object({ ids: z.array(z.string().min(1)).min(1).max(100) });
const EstimateOutput = z.object({
  estimates: z.array(z.object({ id: z.string(), title: z.string(), estimatedMinutes: z.number().optional() })),
  totalMinutes: z.number(),
  totalHours: z.number(),
});

export const estimateDurationTool: Tool<z.infer<typeof EstimateOutput>> = {
  name: 'estimate_duration',
  description:
    'Sum estimated minutes across tasks. Returns per-task estimates and totals. Use to answer "how long will my day take".',
  permission: 'read',
  inputSchema: EstimateInput,
  outputSchema: EstimateOutput,
  examples: ['estimate_duration({ ids: ["a","b"] })'],
  async execute(args: unknown, ctx: ToolContext) {
    const { ids } = args as z.infer<typeof EstimateInput>;
    const all = await ctx.service.getTasks(ctx.userId, { limit: 500 });
    const tasks = all.filter((t) => ids.includes(t.id));
    const estimates = tasks.map((t) => ({ id: t.id, title: t.title, estimatedMinutes: t.estimatedMinutes }));
    const totalMinutes = estimates.reduce((sum, e) => sum + (e.estimatedMinutes ?? 0), 0);
    return { estimates, totalMinutes, totalHours: Math.round((totalMinutes / 60) * 100) / 100 };
  },
};
