/**
 * HTTP client for the API. Centralises fetch with auth headers, JSON parsing,
 * and error normalisation. Also provides an HTTP-backed TaskService
 * implementation that the agent harness can use when run client-side (optional
 * — by default the agent runs server-side via the SSE endpoint).
 */

import type {
  TaskService,
  TaskQuery,
  Task,
  TaskCreateInput,
  TaskUpdateInput,
  Conversation,
  Message,
  ToolCall,
  ExecutionLog,
  UserPreferences,
  Category,
  Label,
  Analytics,
  Notification,
  NotificationKind,
  ActivityLog,
} from '@ai-task-os/shared';
import { env, getAuthToken } from './env';

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${env.apiUrl}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.details);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

// ─── HTTP-backed TaskService (used when running the agent client-side) ────────

export class HttpTaskService implements TaskService {
  async createTask(userId: string, input: TaskCreateInput): Promise<Task> {
    return (await api.post<{ task: Task }>('/tasks', input)).task;
  }
  async getTask(userId: string, id: string): Promise<Task | null> {
    try {
      return (await api.get<{ task: Task }>(`/tasks/${id}`)).task;
    } catch {
      return null;
    }
  }
  async getTasks(userId: string, query?: TaskQuery): Promise<Task[]> {
    const qs = toQuery(query);
    return (await api.get<{ tasks: Task[] }>(`/tasks${qs}`)).tasks;
  }
  async updateTask(userId: string, input: TaskUpdateInput): Promise<Task> {
    return (await api.patch<{ task: Task }>(`/tasks/${input.id}`, input)).task;
  }
  async deleteTask(userId: string, id: string): Promise<void> {
    await api.delete(`/tasks/${id}`);
  }
  async completeTask(userId: string, id: string): Promise<Task> {
    return (await api.post<{ task: Task }>(`/tasks/${id}/complete`)).task;
  }
  async uncompleteTask(userId: string, id: string): Promise<Task> {
    return (await api.post<{ task: Task }>(`/tasks/${id}/uncomplete`)).task;
  }
  async archiveTask(userId: string, id: string): Promise<Task> {
    return (await api.post<{ task: Task }>(`/tasks/${id}/archive`)).task;
  }
  async restoreTask(userId: string, id: string): Promise<Task> {
    return (await api.post<{ task: Task }>(`/tasks/${id}/restore`)).task;
  }
  async duplicateTask(userId: string, id: string): Promise<Task> {
    return (await api.post<{ task: Task }>(`/tasks/${id}/duplicate`)).task;
  }
  async bulkComplete(userId: string, ids: string[]): Promise<{ updated: number }> {
    return api.post('/tasks/bulk/complete', { ids });
  }
  async bulkDelete(userId: string, ids: string[]): Promise<{ deleted: number }> {
    return api.post('/tasks/bulk/delete', { ids });
  }
  async bulkArchive(userId: string, ids: string[]): Promise<{ updated: number }> {
    return api.post('/tasks/bulk/archive', { ids });
  }
  async bulkAssignLabels(userId: string, ids: string[], labels: string[]): Promise<{ updated: number }> {
    return api.post('/tasks/bulk/labels', { ids, labels });
  }
  async bulkChangeCategory(userId: string, ids: string[], categoryId: string | null): Promise<{ updated: number }> {
    return api.post('/tasks/bulk/category', { ids, categoryId });
  }
  async bulkChangePriority(userId: string, ids: string[], priority: Task['priority']): Promise<{ updated: number }> {
    return api.post('/tasks/bulk/priority', { ids, priority });
  }
  async listCategories(userId: string): Promise<Category[]> {
    return (await api.get<{ categories: Category[] }>('/meta/categories')).categories;
  }
  async listLabels(userId: string): Promise<Label[]> {
    return (await api.get<{ labels: Label[] }>('/meta/labels')).labels;
  }
  async createCategory(userId: string, input: { name: string; color?: string }): Promise<Category> {
    return (await api.post<{ category: Category }>('/meta/categories', input)).category;
  }
  async updateCategory(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Category> {
    return (await api.patch<{ category: Category }>(`/meta/categories/${id}`, patch)).category;
  }
  async deleteCategory(userId: string, id: string): Promise<void> {
    await api.delete(`/meta/categories/${id}`);
  }
  async createLabel(userId: string, input: { name: string; color?: string }): Promise<Label> {
    return (await api.post<{ label: Label }>('/meta/labels', input)).label;
  }
  async updateLabel(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Label> {
    return (await api.patch<{ label: Label }>(`/meta/labels/${id}`, patch)).label;
  }
  async deleteLabel(userId: string, id: string): Promise<void> {
    await api.delete(`/meta/labels/${id}`);
  }
  async getAnalytics(userId: string): Promise<Analytics> {
    return (await api.get<{ analytics: Analytics }>('/analytics')).analytics;
  }
  async createConversation(userId: string, title?: string): Promise<Conversation> {
    return (await api.post<{ conversation: Conversation }>('/conversations', { title })).conversation;
  }
  async listConversations(userId: string): Promise<Conversation[]> {
    return (await api.get<{ conversations: Conversation[] }>('/conversations')).conversations;
  }
  async getConversation(userId: string, id: string): Promise<Conversation | null> {
    try {
      return (await api.get<{ conversation: Conversation }>(`/conversations/${id}`)).conversation;
    } catch {
      return null;
    }
  }
  async updateConversation(userId: string, id: string, patch: Partial<Pick<Conversation, 'title' | 'pinned'>>): Promise<Conversation> {
    return (await api.patch<{ conversation: Conversation }>(`/conversations/${id}`, patch)).conversation;
  }
  async deleteConversation(userId: string, id: string): Promise<void> {
    await api.delete(`/conversations/${id}`);
  }
  async listMessages(userId: string, conversationId: string): Promise<Message[]> {
    return (await api.get<{ messages: Message[] }>(`/conversations/${conversationId}/messages`)).messages;
  }
  async appendMessage(userId: string, msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    return (await api.post<{ message: Message }>(`/conversations/${msg.conversationId}/messages`, msg)).message;
  }
  async recordToolCall(userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall> {
    return { ...call, id: `tc_${Date.now()}` };
  }
  async recordExecutionLog(userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog> {
    return { ...log, id: `log_${Date.now()}` };
  }
  async listNotifications(userId: string): Promise<Notification[]> {
    return (await api.get<{ notifications: Notification[] }>('/notifications')).notifications;
  }
  async createNotification(userId: string, input: { kind: NotificationKind; title: string; body?: string }): Promise<Notification> {
    return (await api.post<{ notification: Notification }>('/notifications', input)).notification;
  }
  async markNotificationRead(userId: string, id: string, read: boolean): Promise<Notification> {
    return (await api.patch<{ notification: Notification }>(`/notifications/${id}`, { read })).notification;
  }
  async deleteNotification(userId: string, id: string): Promise<void> {
    await api.delete(`/notifications/${id}`);
  }
  async logActivity(userId: string, input: { action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<ActivityLog> {
    return (await api.post<{ activityLog: ActivityLog }>('/meta/activity-logs', input)).activityLog;
  }
  async listActivityLogs(userId: string, limit?: number): Promise<ActivityLog[]> {
    const qs = limit ? `?limit=${limit}` : '';
    return (await api.get<{ activityLogs: ActivityLog[] }>(`/meta/activity-logs${qs}`)).activityLogs;
  }
  async listExecutionLogs(userId: string, limit?: number): Promise<ExecutionLog[]> {
    const qs = limit ? `?limit=${limit}` : '';
    return (await api.get<{ executionLogs: ExecutionLog[] }>(`/meta/execution-logs${qs}`)).executionLogs;
  }
  async listToolCalls(userId: string, limit?: number): Promise<ToolCall[]> {
    const qs = limit ? `?limit=${limit}` : '';
    return (await api.get<{ toolCalls: ToolCall[] }>(`/meta/tool-calls${qs}`)).toolCalls;
  }
  async getPreferences(userId: string): Promise<UserPreferences> {
    return (await api.get<{ preferences: UserPreferences }>('/preferences')).preferences;
  }
  async updatePreferences(userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
    return (await api.patch<{ preferences: UserPreferences }>('/preferences', patch)).preferences;
  }
}

function toQuery(query?: TaskQuery): string {
  if (!query) return '';
  const parts: string[] = [];
  if (query.status) parts.push(`status=${query.status}`);
  if (query.priority) parts.push(`priority=${query.priority}`);
  if (query.categoryId !== undefined) parts.push(`categoryId=${query.categoryId ?? 'null'}`);
  if (query.labels?.length) parts.push(`labels=${query.labels.join(',')}`);
  if (query.dueBefore) parts.push(`dueBefore=${query.dueBefore}`);
  if (query.dueAfter) parts.push(`dueAfter=${query.dueAfter}`);
  if (query.search) parts.push(`search=${encodeURIComponent(query.search)}`);
  if (query.sortField) parts.push(`sortField=${query.sortField}`);
  if (query.sortDirection) parts.push(`sortDirection=${query.sortDirection}`);
  if (query.limit) parts.push(`limit=${query.limit}`);
  return parts.length ? `?${parts.join('&')}` : '';
}
