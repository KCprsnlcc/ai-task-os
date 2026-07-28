/**
 * Observability data hooks (TanStack Query). Read-only queries for activity
 * logs, execution logs, and tool calls. Kept separate from use-tasks.ts to
 * avoid merge conflicts with the backend agent working in parallel.
 */

import { useQuery } from '@tanstack/react-query';
import { SupabaseTaskService } from '@/lib/supabase-task-service';
import type { ActivityLog, ExecutionLog, ToolCall } from '@tusk/shared';

const service = new SupabaseTaskService();
// RLS scopes all queries to the authenticated user; this placeholder satisfies
// the service method signatures but is never used for scoping.
const USER_ID_PLACEHOLDER = 'auth-user';

export const observabilityKeys = {
  activityLogs: (limit: number) => ['activity-logs', limit] as const,
  executionLogs: (limit: number) => ['execution-logs', limit] as const,
  toolCalls: (limit: number) => ['tool-calls', limit] as const,
};

/** Recent user activity entries (task.create, task.complete, etc.). */
export function useActivityLogs(limit = 50) {
  return useQuery({
    queryKey: observabilityKeys.activityLogs(limit),
    queryFn: async () => service.listActivityLogs(USER_ID_PLACEHOLDER, limit),
  });
}

/** Recent LLM execution logs (latency, tokens, cost, model). */
export function useExecutionLogs(limit = 50) {
  return useQuery({
    queryKey: observabilityKeys.executionLogs(limit),
    queryFn: async () => service.listExecutionLogs(USER_ID_PLACEHOLDER, limit),
  });
}

/** Recent tool call records (name, status, duration, correlation). */
export function useToolCalls(limit = 50) {
  return useQuery({
    queryKey: observabilityKeys.toolCalls(limit),
    queryFn: async () => service.listToolCalls(USER_ID_PLACEHOLDER, limit),
  });
}

export type { ActivityLog, ExecutionLog, ToolCall };
