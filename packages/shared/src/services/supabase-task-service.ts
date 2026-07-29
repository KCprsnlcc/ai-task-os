/**
 * SupabaseTaskService
 *
 * Concrete `TaskService` backed by Supabase (Postgres). Uses the service-role
 * admin client (bypasses RLS) and scopes every query by `userId` explicitly.
 *
 * Row → domain mapping: Supabase returns snake_case columns with `null` for
 * optional fields; we normalise to the camelCase domain model defined in
 * @tusk/shared. Labels are stored via the `task_labels` join table and
 * hydrated into the task's `labels` string array (label names).
 */

import type { TaskService, TaskQuery } from '../ai/types';
import type {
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
} from '../schemas/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

interface TaskRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  notes: string | null;
  priority: Task['priority'];
  status: Task['status'];
  category_id: string | null;
  due_date: string | null;
  reminder_at: string | null;
  estimated_minutes: number | null;
  completed_at: string | null;
  archived_at: string | null;
  order: number;
  created_at: string;
  updated_at: string;
}

export class SupabaseTaskService implements TaskService {
  constructor(private readonly admin: SupabaseClient) {}

  // ─── Tasks ───────────────────────────────────────────────────────────────

  async createTask(userId: string, input: TaskCreateInput): Promise<Task> {
    const { data, error } = await this.admin
      .from('tasks')
      .insert({
        user_id: userId,
        title: input.title,
        description: input.description ?? null,
        notes: input.notes ?? null,
        priority: input.priority ?? 'medium',
        status: input.status ?? 'active',
        category_id: input.categoryId ?? null,
        due_date: input.dueDate ?? null,
        reminder_at: input.reminderAt ?? null,
        estimated_minutes: input.estimatedMinutes ?? null,
        order: input.order ?? 0,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createTask failed');
    const task = rowToTask(data as TaskRow);
    if (input.labels && input.labels.length > 0) {
      await this.syncLabels(userId, task.id, input.labels);
      task.labels = input.labels;
    }
    return task;
  }

  async bulkCreate(userId: string, inputs: TaskCreateInput[]): Promise<{ created: number; tasks: Task[] }> {
    const tasks: Task[] = [];
    for (const input of inputs) {
      const task = await this.createTask(userId, input);
      tasks.push(task);
    }
    return { created: tasks.length, tasks };
  }

  async getTask(userId: string, id: string): Promise<Task | null> {
    const { data } = await this.admin
      .from('tasks')
      .select()
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (!data) return null;
    const task = rowToTask(data as TaskRow);
    const labelMap = await this.hydrateLabels(userId, [task.id]);
    task.labels = labelMap.get(task.id) ?? [];
    return task;
  }

  async getTasks(userId: string, query?: TaskQuery): Promise<Task[]> {
    let q = this.admin.from('tasks').select().eq('user_id', userId);
    if (query?.status) q = q.eq('status', query.status);
    if (query?.priority) q = q.eq('priority', query.priority);
    if (query?.categoryId !== undefined) q = q.eq('category_id', query.categoryId);
    if (query?.dueBefore) q = q.lte('due_date', query.dueBefore);
    if (query?.dueAfter) q = q.gte('due_date', query.dueAfter);
    if (query?.search) q = q.or(`title.ilike.%${query.search}%,description.ilike.%${query.search}%,notes.ilike.%${query.search}%`);
    const sortField = query?.sortField ?? 'createdAt';
    const sortCol = sortField === 'dueDate' ? 'due_date' : sortField === 'createdAt' ? 'created_at' : sortField === 'updatedAt' ? 'updated_at' : sortField;
    q = query?.sortDirection === 'desc' ? q.order(sortCol, { ascending: false }) : q.order(sortCol, { ascending: true });
    if (query?.limit) q = q.limit(query.limit);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const tasks = (data as TaskRow[]).map(rowToTask);
    // Hydrate labels via a batched query (not N+1).
    if (tasks.length > 0) {
      const labelMap = await this.hydrateLabels(userId, tasks.map((t) => t.id));
      for (const t of tasks) t.labels = labelMap.get(t.id) ?? [];
    }
    // Label filtering happens post-load (labels are in a join table).
    if (query?.labels?.length) {
      return tasks.filter((t) => query.labels!.every((l) => t.labels.includes(l)));
    }
    return tasks;
  }

  async updateTask(userId: string, input: TaskUpdateInput): Promise<Task> {
    const { id, ...patch } = input;
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.notes !== undefined) update.notes = patch.notes;
    if (patch.priority !== undefined) update.priority = patch.priority;
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.categoryId !== undefined) update.category_id = patch.categoryId;
    if (patch.dueDate !== undefined) update.due_date = patch.dueDate;
    if (patch.reminderAt !== undefined) update.reminder_at = patch.reminderAt;
    if (patch.estimatedMinutes !== undefined) update.estimated_minutes = patch.estimatedMinutes;
    if (patch.completedAt !== undefined) update.completed_at = patch.completedAt;
    if (patch.archivedAt !== undefined) update.archived_at = patch.archivedAt;
    if (patch.order !== undefined) update.order = patch.order;

    const { data, error } = await this.admin
      .from('tasks')
      .update(update)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'updateTask failed');
    const task = rowToTask(data as TaskRow);
    if (patch.labels !== undefined) {
      await this.syncLabels(userId, task.id, patch.labels);
      task.labels = patch.labels;
    }
    return task;
  }

  async deleteTask(userId: string, id: string): Promise<void> {
    const { error } = await this.admin.from('tasks').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  async completeTask(userId: string, id: string): Promise<Task> {
    return this.updateTask(userId, { id, status: 'completed', completedAt: new Date().toISOString(), archivedAt: null });
  }
  async uncompleteTask(userId: string, id: string): Promise<Task> {
    return this.updateTask(userId, { id, status: 'active', completedAt: null });
  }
  async archiveTask(userId: string, id: string): Promise<Task> {
    return this.updateTask(userId, { id, status: 'archived', archivedAt: new Date().toISOString() });
  }
  async restoreTask(userId: string, id: string): Promise<Task> {
    return this.updateTask(userId, { id, status: 'active', archivedAt: null });
  }

  async duplicateTask(userId: string, id: string): Promise<Task> {
    const existing = await this.getTask(userId, id);
    if (!existing) throw new Error(`Task not found: ${id}`);
    const { id: _id, userId: _u, createdAt: _c, updatedAt: _up, ...rest } = existing;
    void _id; void _u; void _c; void _up;
    return this.createTask(userId, { ...rest, title: `Copy of ${existing.title}` });
  }

  // ─── Bulk ────────────────────────────────────────────────────────────────

  async bulkComplete(userId: string, ids: string[]): Promise<{ updated: number }> {
    const { data, error } = await this.admin
      .from('tasks')
      .update({ status: 'completed', completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', userId)
      .eq('status', 'active')
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  async bulkDelete(userId: string, ids: string[]): Promise<{ deleted: number }> {
    const { data, error } = await this.admin.from('tasks').delete().in('id', ids).eq('user_id', userId).select('id');
    if (error) throw new Error(error.message);
    return { deleted: (data ?? []).length };
  }

  async bulkArchive(userId: string, ids: string[]): Promise<{ updated: number }> {
    const { data, error } = await this.admin
      .from('tasks')
      .update({ status: 'archived', archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', userId)
      .neq('status', 'archived')
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  async bulkAssignLabels(userId: string, ids: string[], labels: string[]): Promise<{ updated: number }> {
    for (const id of ids) {
      const t = await this.getTask(userId, id);
      if (!t) continue;
      const merged = [...new Set([...t.labels, ...labels])];
      await this.syncLabels(userId, id, merged);
    }
    return { updated: ids.length };
  }

  async bulkChangeCategory(userId: string, ids: string[], categoryId: string | null): Promise<{ updated: number }> {
    const { data, error } = await this.admin
      .from('tasks')
      .update({ category_id: categoryId, updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', userId)
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  async bulkChangePriority(userId: string, ids: string[], priority: Task['priority']): Promise<{ updated: number }> {
    const { data, error } = await this.admin
      .from('tasks')
      .update({ priority, updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', userId)
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  // ─── Categories & labels ──────────────────────────────────────────────────

  async listCategories(userId: string): Promise<Category[]> {
    const { data, error } = await this.admin.from('categories').select().eq('user_id', userId).order('name');
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToCategory(r as Record<string, unknown>));
  }

  async listLabels(userId: string): Promise<Label[]> {
    const { data, error } = await this.admin.from('labels').select().eq('user_id', userId).order('name');
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToLabel(r as Record<string, unknown>));
  }

  async createCategory(userId: string, input: { name: string; color?: string }): Promise<Category> {
    const { data, error } = await this.admin
      .from('categories')
      .insert({ user_id: userId, name: input.name, color: input.color ?? null })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createCategory failed');
    return rowToCategory(data as Record<string, unknown>);
  }

  async updateCategory(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Category> {
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.color !== undefined) update.color = patch.color;
    const { data, error } = await this.admin
      .from('categories')
      .update(update)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'updateCategory failed');
    return rowToCategory(data as Record<string, unknown>);
  }

  async deleteCategory(userId: string, id: string): Promise<void> {
    const { error } = await this.admin.from('categories').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  async createLabel(userId: string, input: { name: string; color?: string }): Promise<Label> {
    const { data, error } = await this.admin
      .from('labels')
      .insert({ user_id: userId, name: input.name, color: input.color ?? null })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createLabel failed');
    return rowToLabel(data as Record<string, unknown>);
  }

  async updateLabel(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Label> {
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.color !== undefined) update.color = patch.color;
    const { data, error } = await this.admin
      .from('labels')
      .update(update)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'updateLabel failed');
    return rowToLabel(data as Record<string, unknown>);
  }

  async deleteLabel(userId: string, id: string): Promise<void> {
    const { error } = await this.admin.from('labels').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  async getAnalytics(userId: string): Promise<Analytics> {
    const tasks = await this.getTasks(userId, { limit: 1000 });
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startWeek = startToday - (((now.getDay() + 6) % 7) * 86_400_000);
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const completedToday = tasks.filter((t) => t.completedAt && new Date(t.completedAt).getTime() >= startToday).length;
    const completedThisWeek = tasks.filter((t) => t.completedAt && new Date(t.completedAt).getTime() >= startWeek).length;
    const completedThisMonth = tasks.filter((t) => t.completedAt && new Date(t.completedAt).getTime() >= startMonth).length;
    const active = tasks.filter((t) => t.status === 'active').length;
    const overdue = tasks.filter((t) => t.status === 'active' && t.dueDate && new Date(t.dueDate).getTime() < Date.now()).length;
    const productivityScore = Math.min(100, Math.round((completedThisWeek / Math.max(1, active + completedThisWeek)) * 100));
    const completionTimes = tasks
      .filter((t) => t.completedAt)
      .map((t) => (new Date(t.completedAt!).getTime() - new Date(t.createdAt).getTime()) / 60_000);
    const averageCompletionMinutes = completionTimes.length
      ? completionTimes.reduce((a, b) => a + b, 0) / completionTimes.length
      : 0;
    return {
      completedToday,
      completedThisWeek,
      completedThisMonth,
      productivityScore,
      streakDays: computeStreak(tasks),
      averageCompletionMinutes,
      totalActive: active,
      totalOverdue: overdue,
    };
  }

  // ─── Conversations & messages ─────────────────────────────────────────────

  async createConversation(userId: string, title = 'New conversation'): Promise<Conversation> {
    const { data, error } = await this.admin
      .from('conversations')
      .insert({ user_id: userId, title })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createConversation failed');
    return rowToConversation(data as Record<string, unknown>);
  }

  async listConversations(userId: string): Promise<Conversation[]> {
    const { data, error } = await this.admin
      .from('conversations')
      .select()
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToConversation(r as Record<string, unknown>));
  }

  async getConversation(userId: string, id: string): Promise<Conversation | null> {
    const { data } = await this.admin.from('conversations').select().eq('id', id).eq('user_id', userId).maybeSingle();
    return data ? rowToConversation(data as Record<string, unknown>) : null;
  }

  async updateConversation(userId: string, id: string, patch: Partial<Pick<Conversation, 'title' | 'pinned'>>): Promise<Conversation> {
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.pinned !== undefined) update.pinned = patch.pinned;
    const { data, error } = await this.admin.from('conversations').update(update).eq('id', id).eq('user_id', userId).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updateConversation failed');
    return rowToConversation(data as Record<string, unknown>);
  }

  async deleteConversation(userId: string, id: string): Promise<void> {
    const { error } = await this.admin.from('conversations').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  async listMessages(userId: string, conversationId: string): Promise<Message[]> {
    const { data, error } = await this.admin
      .from('messages')
      .select()
      .eq('conversation_id', conversationId)
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToMessage(r as Record<string, unknown>));
  }

  async appendMessage(userId: string, msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    const { data, error } = await this.admin
      .from('messages')
      .insert({
        conversation_id: msg.conversationId,
        user_id: userId,
        role: msg.role,
        content: msg.content,
        tool_call_ids: msg.toolCalls,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'appendMessage failed');
    return rowToMessage(data as Record<string, unknown>);
  }

  // ─── Observability ────────────────────────────────────────────────────────

  async recordToolCall(userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall> {
    const { data, error } = await this.admin
      .from('tool_calls')
      .insert({
        user_id: userId,
        conversation_id: call.conversationId ?? null,
        message_id: call.messageId ?? null,
        tool_name: call.toolName,
        arguments: call.arguments,
        result: call.result ?? null,
        status: call.status,
        error: call.error ?? null,
        correlation_id: call.correlationId,
        started_at: call.startedAt,
        finished_at: call.finishedAt ?? null,
        duration_ms: call.durationMs ?? null,
        retry_count: call.retryCount,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'recordToolCall failed');
    return { ...call, id: (data as { id: string }).id };
  }

  async recordExecutionLog(userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog> {
    const { error } = await this.admin.from('execution_logs').insert({
      user_id: userId,
      correlation_id: log.correlationId,
      timestamp: log.timestamp,
      latency_ms: log.latencyMs,
      model: log.model,
      prompt_token_count: log.promptTokenCount ?? null,
      completion_token_count: log.completionTokenCount ?? null,
      total_token_count: log.totalTokenCount ?? null,
      estimated_cost_usd: log.estimatedCostUsd ?? null,
      selected_tool: log.selectedTool ?? null,
      arguments: log.arguments ?? null,
      result: log.result ?? null,
      error: log.error ?? null,
      retry_count: log.retryCount,
    });
    if (error) throw new Error(error.message);
    return { ...log, id: `log_${Date.now()}` };
  }

  // ─── Notifications ──────────────────────────────────────────────────────────

  async listNotifications(userId: string): Promise<Notification[]> {
    const { data, error } = await this.admin
      .from('notifications')
      .select()
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToNotification(r as Record<string, unknown>));
  }

  async createNotification(userId: string, input: { kind: NotificationKind; title: string; body?: string }): Promise<Notification> {
    const { data, error } = await this.admin
      .from('notifications')
      .insert({
        user_id: userId,
        kind: input.kind,
        title: input.title,
        body: input.body ?? null,
        read: false,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createNotification failed');
    return rowToNotification(data as Record<string, unknown>);
  }

  async markNotificationRead(userId: string, id: string, read: boolean): Promise<Notification> {
    const { data, error } = await this.admin
      .from('notifications')
      .update({ read })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'markNotificationRead failed');
    return rowToNotification(data as Record<string, unknown>);
  }

  async deleteNotification(userId: string, id: string): Promise<void> {
    const { error } = await this.admin.from('notifications').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  // ─── Activity logs ──────────────────────────────────────────────────────────

  async logActivity(userId: string, input: { action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<ActivityLog> {
    const { data, error } = await this.admin
      .from('activity_logs')
      .insert({
        user_id: userId,
        action: input.action,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        metadata: input.metadata ?? null,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'logActivity failed');
    return rowToActivityLog(data as Record<string, unknown>);
  }

  async listActivityLogs(userId: string, limit = 50): Promise<ActivityLog[]> {
    const { data, error } = await this.admin
      .from('activity_logs')
      .select()
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToActivityLog(r as Record<string, unknown>));
  }

  // ─── Execution observability (reads) ────────────────────────────────────────

  async listExecutionLogs(userId: string, limit = 50): Promise<ExecutionLog[]> {
    const { data, error } = await this.admin
      .from('execution_logs')
      .select()
      .eq('user_id', userId)
      .order('timestamp', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToExecutionLog(r as Record<string, unknown>));
  }

  async listToolCalls(userId: string, limit = 50): Promise<ToolCall[]> {
    const { data, error } = await this.admin
      .from('tool_calls')
      .select()
      .eq('user_id', userId)
      .order('started_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data as unknown[]).map((r) => rowToToolCall(r as Record<string, unknown>));
  }

  // ─── Preferences ──────────────────────────────────────────────────────────

  async getPreferences(userId: string): Promise<UserPreferences> {
    const { data } = await this.admin.from('user_preferences').select().eq('user_id', userId).maybeSingle();
    if (data) return rowToPreferences(data as Record<string, unknown>, userId);
    // Lazy-create defaults.
    const prefs: UserPreferences = {
      userId,
      theme: 'system',
      defaultPriority: 'medium',
      defaultView: 'today',
      aiModel: 'openai/gpt-4o-mini',
      streamingEnabled: true,
      notificationsEnabled: true,
      keyboardShortcutsEnabled: true,
    };
    await this.admin.from('user_preferences').insert({ user_id: userId }).then(() => undefined);
    return prefs;
  }

  async updatePreferences(userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.theme !== undefined) update.theme = patch.theme;
    if (patch.defaultPriority !== undefined) update.default_priority = patch.defaultPriority;
    if (patch.defaultView !== undefined) update.default_view = patch.defaultView;
    if (patch.aiModel !== undefined) update.ai_model = patch.aiModel;
    if (patch.streamingEnabled !== undefined) update.streaming_enabled = patch.streamingEnabled;
    if (patch.notificationsEnabled !== undefined) update.notifications_enabled = patch.notificationsEnabled;
    if (patch.keyboardShortcutsEnabled !== undefined) update.keyboard_shortcuts_enabled = patch.keyboardShortcutsEnabled;
    const { data, error } = await this.admin
      .from('user_preferences')
      .upsert({ user_id: userId, ...update })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'updatePreferences failed');
    return rowToPreferences(data as Record<string, unknown>, userId);
  }

  // ─── Label join helpers ───────────────────────────────────────────────────

  /**
   * Batch-load label names for a set of task IDs. Returns a Map from taskId to
   * an array of label names. Uses two queries (task_labels + labels) rather than
   * N+1 per task.
   */
  private async hydrateLabels(userId: string, taskIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (taskIds.length === 0) return result;
    // 1. Fetch all join rows for these tasks.
    const { data: joins, error: jErr } = await this.admin
      .from('task_labels')
      .select('task_id, label_id')
      .in('task_id', taskIds);
    if (jErr || !joins || joins.length === 0) return result;
    // 2. Fetch label names for the referenced label IDs.
    const labelIds = [...new Set((joins as { label_id: string }[]).map((j) => j.label_id))];
    const { data: labels, error: lErr } = await this.admin
      .from('labels')
      .select('id, name')
      .eq('user_id', userId)
      .in('id', labelIds);
    if (lErr || !labels) return result;
    const labelNameMap = new Map<string, string>(
      (labels as { id: string; name: string }[]).map((l) => [l.id, l.name]),
    );
    // 3. Assemble per-task label name arrays.
    for (const j of joins as { task_id: string; label_id: string }[]) {
      const name = labelNameMap.get(j.label_id);
      if (!name) continue;
      const arr = result.get(j.task_id) ?? [];
      arr.push(name);
      result.set(j.task_id, arr);
    }
    return result;
  }

  private async syncLabels(userId: string, taskId: string, labels: string[]): Promise<void> {
    // Resolve label names to ids (creating missing labels), then replace joins.
    const labelIds: string[] = [];
    for (const name of labels) {
      const { data: existing } = await this.admin.from('labels').select('id').eq('user_id', userId).eq('name', name).maybeSingle();
      if (existing) {
        labelIds.push((existing as { id: string }).id);
      } else {
        const { data, error } = await this.admin.from('labels').insert({ user_id: userId, name }).select().single();
        if (!error && data) labelIds.push((data as { id: string }).id);
      }
    }
    await this.admin.from('task_labels').delete().eq('task_id', taskId);
    if (labelIds.length > 0) {
      await this.admin.from('task_labels').insert(labelIds.map((label_id) => ({ task_id: taskId, label_id })));
    }
  }
}

// ─── Row mappers ─────────────────────────────────────────────────────────────

function rowToTask(r: TaskRow): Task {
  return {
    id: r.id,
    userId: r.user_id,
    title: r.title,
    description: r.description ?? undefined,
    notes: r.notes ?? undefined,
    priority: r.priority,
    status: r.status,
    categoryId: r.category_id ?? null,
    labels: [], // hydrated by caller when needed; bulk list skips for perf
    dueDate: r.due_date ?? null,
    reminderAt: r.reminder_at ?? null,
    estimatedMinutes: r.estimated_minutes ?? undefined,
    completedAt: r.completed_at ?? null,
    archivedAt: r.archived_at ?? null,
    order: r.order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToCategory(r: Record<string, unknown>): Category {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    name: r.name as string,
    color: (r.color as string | null) ?? undefined,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function rowToLabel(r: Record<string, unknown>): Label {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    name: r.name as string,
    color: (r.color as string | null) ?? undefined,
    createdAt: r.created_at as string,
  };
}

function rowToConversation(r: Record<string, unknown>): Conversation {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    title: r.title as string,
    pinned: r.pinned as boolean,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function rowToMessage(r: Record<string, unknown>): Message {
  return {
    id: r.id as string,
    conversationId: r.conversation_id as string,
    role: r.role as Message['role'],
    content: r.content as string,
    toolCalls: (r.tool_call_ids as string[]) ?? [],
    createdAt: r.created_at as string,
  };
}

function rowToPreferences(r: Record<string, unknown>, userId: string): UserPreferences {
  return {
    userId,
    theme: (r.theme as UserPreferences['theme']) ?? 'system',
    defaultPriority: (r.default_priority as UserPreferences['defaultPriority']) ?? 'medium',
    defaultView: (r.default_view as UserPreferences['defaultView']) ?? 'today',
    aiModel: (r.ai_model as string) ?? 'openai/gpt-4o-mini',
    streamingEnabled: (r.streaming_enabled as boolean) ?? true,
    notificationsEnabled: (r.notifications_enabled as boolean) ?? true,
    keyboardShortcutsEnabled: (r.keyboard_shortcuts_enabled as boolean) ?? true,
  };
}

function rowToNotification(r: Record<string, unknown>): Notification {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    kind: r.kind as Notification['kind'],
    title: r.title as string,
    body: (r.body as string | null) ?? undefined,
    read: (r.read as boolean) ?? false,
    createdAt: r.created_at as string,
  };
}

function rowToActivityLog(r: Record<string, unknown>): ActivityLog {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    action: r.action as string,
    entityType: (r.entity_type as string | null) ?? undefined,
    entityId: (r.entity_id as string | null) ?? undefined,
    metadata: (r.metadata as Record<string, unknown> | null) ?? undefined,
    createdAt: r.created_at as string,
  };
}

function rowToToolCall(r: Record<string, unknown>): ToolCall {
  return {
    id: r.id as string,
    conversationId: (r.conversation_id as string | null) ?? undefined,
    messageId: (r.message_id as string | null) ?? undefined,
    toolName: r.tool_name as string,
    arguments: (r.arguments as Record<string, unknown>) ?? {},
    result: r.result ?? undefined,
    status: r.status as ToolCall['status'],
    error: (r.error as string | null) ?? undefined,
    correlationId: r.correlation_id as string,
    startedAt: r.started_at as string,
    finishedAt: (r.finished_at as string | null) ?? undefined,
    durationMs: (r.duration_ms as number | null) ?? undefined,
    retryCount: (r.retry_count as number) ?? 0,
  };
}

function rowToExecutionLog(r: Record<string, unknown>): ExecutionLog {
  return {
    id: r.id as string,
    correlationId: r.correlation_id as string,
    userId: (r.user_id as string | null) ?? undefined,
    timestamp: r.timestamp as string,
    latencyMs: r.latency_ms as number,
    model: r.model as string,
    promptTokenCount: (r.prompt_token_count as number | null) ?? undefined,
    completionTokenCount: (r.completion_token_count as number | null) ?? undefined,
    totalTokenCount: (r.total_token_count as number | null) ?? undefined,
    estimatedCostUsd: (r.estimated_cost_usd as number | null) ?? undefined,
    selectedTool: (r.selected_tool as string | null) ?? undefined,
    arguments: (r.arguments as Record<string, unknown> | null) ?? undefined,
    result: r.result ?? undefined,
    error: (r.error as string | null) ?? undefined,
    retryCount: (r.retry_count as number) ?? 0,
  };
}

function computeStreak(tasks: Task[]): number {
  const days = new Set<string>();
  for (const t of tasks) {
    if (!t.completedAt) continue;
    days.add(t.completedAt.slice(0, 10));
  }
  let streak = 0;
  const cursor = new Date();
  for (;;) {
    const key = cursor.toISOString().slice(0, 10);
    if (days.has(key)) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else break;
  }
  return streak;
}
