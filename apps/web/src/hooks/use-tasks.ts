/** Task data hooks (TanStack Query). Server cache + mutations with optimistic UI. */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { SupabaseTaskService } from '@/lib/supabase-task-service';
import type { Task, TaskCreateInput, TaskUpdateInput, TaskQuery, Priority, Notification } from '@tusk/shared';
import { useConversationStore } from '@/store/conversation-store';
import { toast } from '@/store/notification-store';

const service = new SupabaseTaskService();
// RLS scopes all queries to the authenticated user; this placeholder satisfies
// the TaskService interface but is never used for scoping.
const USER_ID_PLACEHOLDER = 'auth-user';

function viewToQuery(view: string, search: string, priority: Priority | 'all', sortField: string, sortDirection: string): TaskQuery {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).toISOString();
  const base: TaskQuery = {
    sortField: sortField as TaskQuery['sortField'],
    sortDirection: sortDirection as TaskQuery['sortDirection'],
    search: search || undefined,
    priority: priority === 'all' ? undefined : priority,
  };
  switch (view) {
    case 'today':
      return { ...base, status: 'active', dueBefore: endToday, dueAfter: startToday };
    case 'upcoming':
      return { ...base, status: 'active', dueAfter: startToday };
    case 'completed':
      return { ...base, status: 'completed' };
    case 'archived':
      return { ...base, status: 'archived' };
    case 'all':
    default:
      return { ...base, status: 'active' };
  }
}

export const taskKeys = {
  all: ['tasks'] as const,
  list: (view: string, search: string, priority: string, sortField: string, sortDirection: string) =>
    ['tasks', 'list', view, search, priority, sortField, sortDirection] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
};

export function useTasks() {
  const view = useConversationStore((s) => s.view);
  const search = useConversationStore((s) => s.search);
  const priority = useConversationStore((s) => s.priorityFilter);
  const sortField = useConversationStore((s) => s.sortField);
  const sortDirection = useConversationStore((s) => s.sortDirection);
  return useQuery({
    queryKey: taskKeys.list(view, search, priority, sortField, sortDirection),
    queryFn: async () => service.getTasks(USER_ID_PLACEHOLDER, viewToQuery(view, search, priority, sortField, sortDirection)),
  });
}

export function useTask(id: string | null) {
  return useQuery({
    queryKey: taskKeys.detail(id ?? ''),
    queryFn: async () => (id ? service.getTask(USER_ID_PLACEHOLDER, id) : null),
    enabled: !!id,
  });
}

/**
 * All tasks across every status (no status filter). Used by Kanban and
 * Calendar views which need to show active + completed + archived together.
 */
export function useAllTasks() {
  return useQuery({
    queryKey: ['tasks', 'all-statuses'],
    queryFn: async () =>
      service.getTasks(USER_ID_PLACEHOLDER, { sortField: 'priority', sortDirection: 'desc' }),
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskCreateInput) => service.createTask(USER_ID_PLACEHOLDER, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      toast.success('Task created');
    },
    onError: (e) => toast.error('Create failed', e instanceof Error ? e.message : undefined),
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskUpdateInput) => service.updateTask(USER_ID_PLACEHOLDER, input),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: taskKeys.all });
      const queries = qc.getQueriesData<{ tasks: Task[] }>({ queryKey: ['tasks', 'list'] });
      for (const [key, val] of queries) {
        if (!val) continue;
        qc.setQueryData(key, {
          tasks: val.tasks.map((t) => (t.id === input.id ? { ...t, ...input, updatedAt: new Date().toISOString() } : t)),
        });
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
    onError: (e) => toast.error('Update failed', e instanceof Error ? e.message : undefined),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => service.deleteTask(USER_ID_PLACEHOLDER, id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      toast.success('Task deleted');
    },
  });
}

type Lifecycle = 'complete' | 'uncomplete' | 'archive' | 'restore' | 'duplicate';
export function useLifecycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: Lifecycle }) =>
      service[`${action}Task`](USER_ID_PLACEHOLDER, id) as Promise<Task>,
    onMutate: async ({ id, action }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all });
      const queries = qc.getQueriesData<{ tasks: Task[] }>({ queryKey: ['tasks', 'list'] });
      const now = new Date().toISOString();
      for (const [key, val] of queries) {
        if (!val) continue;
        qc.setQueryData(key, {
          tasks: val.tasks.map((t) => {
            if (t.id !== id) return t;
            if (action === 'complete') return { ...t, status: 'completed', completedAt: now };
            if (action === 'uncomplete') return { ...t, status: 'active', completedAt: null };
            if (action === 'archive') return { ...t, status: 'archived', archivedAt: now };
            if (action === 'restore') return { ...t, status: 'active', archivedAt: null };
            return t;
          }),
        });
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

type BulkAction = 'bulkComplete' | 'bulkDelete' | 'bulkArchive';
export function useBulk() {
  const qc = useQueryClient();
  const clearSelection = useConversationStore((s) => s.clearSelection);
  return useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: BulkAction }) =>
      service[action](USER_ID_PLACEHOLDER, ids) as Promise<{ updated?: number; deleted?: number }>,
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      clearSelection();
      const n = _data?.updated ?? _data?.deleted ?? vars.ids.length;
      toast.success(`${n} task(s) updated`);
    },
  });
}

export function useBulkLabels() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, labels }: { ids: string[]; labels: string[] }) =>
      service.bulkAssignLabels(USER_ID_PLACEHOLDER, ids, labels),
    onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useBulkPriority() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, priority }: { ids: string[]; priority: Priority }) =>
      service.bulkChangePriority(USER_ID_PLACEHOLDER, ids, priority),
    onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

// Analytics + meta
export function useAnalytics() {
  return useQuery({ queryKey: ['analytics'], queryFn: () => service.getAnalytics(USER_ID_PLACEHOLDER) });
}
export function useLabels() {
  return useQuery({ queryKey: ['labels'], queryFn: () => service.listLabels(USER_ID_PLACEHOLDER) });
}
export function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => service.listCategories(USER_ID_PLACEHOLDER) });
}
export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; color?: string }) => service.createCategory(USER_ID_PLACEHOLDER, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  });
}
export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; color?: string }) =>
      service.updateCategory(USER_ID_PLACEHOLDER, id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  });
}
export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => service.deleteCategory(USER_ID_PLACEHOLDER, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  });
}
export function useCreateLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; color?: string }) => service.createLabel(USER_ID_PLACEHOLDER, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['labels'] }),
  });
}
export function useUpdateLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; color?: string }) =>
      service.updateLabel(USER_ID_PLACEHOLDER, id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['labels'] }),
  });
}
export function useDeleteLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => service.deleteLabel(USER_ID_PLACEHOLDER, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['labels'] }),
  });
}
export function usePreferences() {
  return useQuery({ queryKey: ['preferences'], queryFn: () => service.getPreferences(USER_ID_PLACEHOLDER) });
}
export function useUpdatePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Parameters<SupabaseTaskService['updatePreferences']>[1]) =>
      service.updatePreferences(USER_ID_PLACEHOLDER, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['preferences'] }),
  });
}

// Conversations
export const conversationKeys = {
  all: ['conversations'] as const,
  messages: (id: string) => ['conversations', id, 'messages'] as const,
  toolCalls: (id: string) => ['conversations', id, 'toolCalls'] as const,
};

export function useConversations() {
  return useQuery({ queryKey: conversationKeys.all, queryFn: () => service.listConversations(USER_ID_PLACEHOLDER) });
}
export function useCreateConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title?: string) => service.createConversation(USER_ID_PLACEHOLDER, title),
    onSuccess: () => qc.invalidateQueries({ queryKey: conversationKeys.all }),
  });
}
export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => service.deleteConversation(USER_ID_PLACEHOLDER, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: conversationKeys.all }),
  });
}
export function useUpdateConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title, pinned }: { id: string; title?: string; pinned?: boolean }) =>
      service.updateConversation(USER_ID_PLACEHOLDER, id, { title, pinned }),
    onSuccess: () => qc.invalidateQueries({ queryKey: conversationKeys.all }),
  });
}
export function useMessages(conversationId: string | null) {
  return useQuery({
    queryKey: conversationKeys.messages(conversationId ?? ''),
    queryFn: () => service.listMessages(USER_ID_PLACEHOLDER, conversationId!),
    enabled: !!conversationId,
  });
}
export function useToolCalls(conversationId: string | null) {
  return useQuery({
    queryKey: conversationKeys.toolCalls(conversationId ?? ''),
    queryFn: () => service.listToolCallsByConversation(USER_ID_PLACEHOLDER, conversationId!),
    enabled: !!conversationId,
  });
}

// Notifications
export const notificationKeys = {
  all: ['notifications'] as const,
};

export type NotificationCreateInput = {
  kind: Notification['kind'];
  title: string;
  body?: string;
};

export function useNotifications() {
  return useQuery({
    queryKey: notificationKeys.all,
    queryFn: async () => service.listNotifications(USER_ID_PLACEHOLDER),
  });
}

export function useCreateNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NotificationCreateInput) => service.createNotification(USER_ID_PLACEHOLDER, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, read }: { id: string; read: boolean }) =>
      service.markNotificationRead(USER_ID_PLACEHOLDER, id, read),
    onSuccess: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export function useDeleteNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => service.deleteNotification(USER_ID_PLACEHOLDER, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}


