/**
 * Browser-side SupabaseTaskService.
 *
 * Implements the full TaskService interface using the browser Supabase client
 * (anon key + user JWT). RLS policies scope every query to the authenticated
 * user — no service-role key needed. This replaces HttpTaskService for all
 * CRUD operations so the web app works without a local API server running.
 *
 * The AI agent endpoint (/agent/run) still goes through the API server because
 * it needs the OpenRouter key (which must never be exposed to the browser).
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
} from '@tusk/shared';
import { supabase } from './supabase-client';

export class SupabaseTaskService implements TaskService {
  /** Get the authenticated user's ID from the current session. */
  private async uid(): Promise<string> {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw new Error('Not authenticated');
    return data.user.id;
  }

  // ─── Tasks ───────────────────────────────────────────────────────────────

  async createTask(_userId: string, input: TaskCreateInput): Promise<Task> {
    const { data, error } = await supabase
      .from('tasks')
      .insert({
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
    const task = rowToTask(data);
    if (input.labels && input.labels.length > 0) {
      await this.syncLabels(task.id, input.labels);
      task.labels = input.labels;
    }
    return task;
  }

  async bulkCreate(_userId: string, inputs: TaskCreateInput[]): Promise<{ created: number; tasks: Task[] }> {
    const tasks: Task[] = [];
    // Insert in batches to stay within Supabase's per-request row limit.
    for (const input of inputs) {
      const task = await this.createTask(_userId, input);
      tasks.push(task);
    }
    return { created: tasks.length, tasks };
  }

  async getTask(_userId: string, id: string): Promise<Task | null> {
    const { data } = await supabase.from('tasks').select().eq('id', id).maybeSingle();
    if (!data) return null;
    const task = rowToTask(data);
    const labelMap = await this.hydrateLabels([task.id]);
    task.labels = labelMap.get(task.id) ?? [];
    return task;
  }

  async getTasks(_userId: string, query?: TaskQuery): Promise<Task[]> {
    let q = supabase.from('tasks').select();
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
    const tasks = (data ?? []).map(rowToTask);
    if (tasks.length > 0) {
      const labelMap = await this.hydrateLabels(tasks.map((t) => t.id));
      for (const t of tasks) t.labels = labelMap.get(t.id) ?? [];
    }
    if (query?.labels?.length) {
      return tasks.filter((t) => query.labels!.every((l) => t.labels.includes(l)));
    }
    return tasks;
  }

  async updateTask(_userId: string, input: TaskUpdateInput): Promise<Task> {
    const { id, ...patch } = input;
    const update: Record<string, unknown> = {};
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

    const { data, error } = await supabase.from('tasks').update(update).eq('id', id).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updateTask failed');
    const task = rowToTask(data);
    if (patch.labels !== undefined) {
      await this.syncLabels(task.id, patch.labels);
      task.labels = patch.labels;
    }
    return task;
  }

  async deleteTask(_userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('tasks').delete().eq('id', id);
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

  async bulkComplete(_userId: string, ids: string[]): Promise<{ updated: number }> {
    const { data, error } = await supabase
      .from('tasks')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .in('id', ids)
      .eq('status', 'active')
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  async bulkDelete(_userId: string, ids: string[]): Promise<{ deleted: number }> {
    const { data, error } = await supabase.from('tasks').delete().in('id', ids).select('id');
    if (error) throw new Error(error.message);
    return { deleted: (data ?? []).length };
  }

  async bulkArchive(_userId: string, ids: string[]): Promise<{ updated: number }> {
    const { data, error } = await supabase
      .from('tasks')
      .update({ status: 'archived', archived_at: new Date().toISOString() })
      .in('id', ids)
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
      await this.syncLabels(id, merged);
    }
    return { updated: ids.length };
  }

  async bulkChangeCategory(_userId: string, ids: string[], categoryId: string | null): Promise<{ updated: number }> {
    const { data, error } = await supabase
      .from('tasks')
      .update({ category_id: categoryId })
      .in('id', ids)
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  async bulkChangePriority(_userId: string, ids: string[], priority: Task['priority']): Promise<{ updated: number }> {
    const { data, error } = await supabase
      .from('tasks')
      .update({ priority })
      .in('id', ids)
      .select('id');
    if (error) throw new Error(error.message);
    return { updated: (data ?? []).length };
  }

  // ─── Categories & labels ──────────────────────────────────────────────────

  async listCategories(_userId: string): Promise<Category[]> {
    const { data, error } = await supabase.from('categories').select().order('name');
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToCategory);
  }

  async listLabels(_userId: string): Promise<Label[]> {
    const { data, error } = await supabase.from('labels').select().order('name');
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToLabel);
  }

  async createCategory(_userId: string, input: { name: string; color?: string }): Promise<Category> {
    const { data, error } = await supabase
      .from('categories')
      .insert({ name: input.name, color: input.color ?? null })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createCategory failed');
    return rowToCategory(data);
  }

  async updateCategory(_userId: string, id: string, patch: { name?: string; color?: string }): Promise<Category> {
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.color !== undefined) update.color = patch.color;
    const { data, error } = await supabase.from('categories').update(update).eq('id', id).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updateCategory failed');
    return rowToCategory(data);
  }

  async deleteCategory(_userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  async createLabel(_userId: string, input: { name: string; color?: string }): Promise<Label> {
    const { data, error } = await supabase
      .from('labels')
      .insert({ name: input.name, color: input.color ?? null })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createLabel failed');
    return rowToLabel(data);
  }

  async updateLabel(_userId: string, id: string, patch: { name?: string; color?: string }): Promise<Label> {
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.color !== undefined) update.color = patch.color;
    const { data, error } = await supabase.from('labels').update(update).eq('id', id).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updateLabel failed');
    return rowToLabel(data);
  }

  async deleteLabel(_userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('labels').delete().eq('id', id);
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

  async createConversation(_userId: string, title = 'New conversation'): Promise<Conversation> {
    const { data, error } = await supabase
      .from('conversations')
      .insert({ title })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createConversation failed');
    return rowToConversation(data);
  }

  async listConversations(_userId: string): Promise<Conversation[]> {
    const { data, error } = await supabase.from('conversations').select().order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToConversation);
  }

  async getConversation(_userId: string, id: string): Promise<Conversation | null> {
    const { data } = await supabase.from('conversations').select().eq('id', id).maybeSingle();
    return data ? rowToConversation(data) : null;
  }

  async updateConversation(_userId: string, id: string, patch: Partial<Pick<Conversation, 'title' | 'pinned'>>): Promise<Conversation> {
    const update: Record<string, unknown> = {};
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.pinned !== undefined) update.pinned = patch.pinned;
    const { data, error } = await supabase.from('conversations').update(update).eq('id', id).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updateConversation failed');
    return rowToConversation(data);
  }

  async deleteConversation(_userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('conversations').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  async listMessages(_userId: string, conversationId: string): Promise<Message[]> {
    const { data, error } = await supabase
      .from('messages')
      .select()
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToMessage);
  }

  async appendMessage(_userId: string, msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    const { data, error } = await supabase
      .from('messages')
      .insert({
        conversation_id: msg.conversationId,
        role: msg.role,
        content: msg.content,
        tool_call_ids: msg.toolCalls,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'appendMessage failed');
    return rowToMessage(data);
  }

  // ─── Observability ────────────────────────────────────────────────────────

  async recordToolCall(_userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall> {
    const { data, error } = await supabase
      .from('tool_calls')
      .insert({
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
    return { ...call, id: data.id };
  }

  async recordExecutionLog(_userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog> {
    const { error } = await supabase.from('execution_logs').insert({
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

  async listNotifications(_userId: string): Promise<Notification[]> {
    const { data, error } = await supabase.from('notifications').select().order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToNotification);
  }

  async createNotification(_userId: string, input: { kind: NotificationKind; title: string; body?: string }): Promise<Notification> {
    const { data, error } = await supabase
      .from('notifications')
      .insert({ kind: input.kind, title: input.title, body: input.body ?? null, read: false })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'createNotification failed');
    return rowToNotification(data);
  }

  async markNotificationRead(_userId: string, id: string, read: boolean): Promise<Notification> {
    const { data, error } = await supabase.from('notifications').update({ read }).eq('id', id).select().single();
    if (error || !data) throw new Error(error?.message ?? 'markNotificationRead failed');
    return rowToNotification(data);
  }

  async deleteNotification(_userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('notifications').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  // ─── Activity logs ──────────────────────────────────────────────────────────

  async logActivity(_userId: string, input: { action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<ActivityLog> {
    const { data, error } = await supabase
      .from('activity_logs')
      .insert({
        action: input.action,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        metadata: input.metadata ?? null,
      })
      .select()
      .single();
    if (error || !data) throw new Error(error?.message ?? 'logActivity failed');
    return rowToActivityLog(data);
  }

  async listActivityLogs(_userId: string, limit = 50): Promise<ActivityLog[]> {
    const { data, error } = await supabase.from('activity_logs').select().order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToActivityLog);
  }

  // ─── Execution observability (reads) ────────────────────────────────────────

  async listExecutionLogs(_userId: string, limit = 50): Promise<ExecutionLog[]> {
    const { data, error } = await supabase.from('execution_logs').select().order('timestamp', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToExecutionLog);
  }

  async listToolCalls(_userId: string, limit = 50): Promise<ToolCall[]> {
    const { data, error } = await supabase.from('tool_calls').select().order('started_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToToolCall);
  }

  async listToolCallsByConversation(_userId: string, conversationId: string): Promise<ToolCall[]> {
    const { data, error } = await supabase
      .from('tool_calls')
      .select()
      .eq('conversation_id', conversationId)
      .order('started_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToToolCall);
  }

  // ─── Preferences ──────────────────────────────────────────────────────────

  async getPreferences(_userId: string): Promise<UserPreferences> {
    const { data } = await supabase.from('user_preferences').select().maybeSingle();
    if (data) return rowToPreferences(data);
    const defaults: UserPreferences = {
      userId: '',
      theme: 'system',
      defaultPriority: 'medium',
      defaultView: 'today',
      aiModel: 'openai/gpt-4o-mini',
      streamingEnabled: true,
      notificationsEnabled: true,
      keyboardShortcutsEnabled: true,
    };
    await supabase.from('user_preferences').insert({});
    return defaults;
  }

  async updatePreferences(_userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const userId = await this.uid();
    const update: Record<string, unknown> = { user_id: userId };
    if (patch.theme !== undefined) update.theme = patch.theme;
    if (patch.defaultPriority !== undefined) update.default_priority = patch.defaultPriority;
    if (patch.defaultView !== undefined) update.default_view = patch.defaultView;
    if (patch.aiModel !== undefined) update.ai_model = patch.aiModel;
    if (patch.streamingEnabled !== undefined) update.streaming_enabled = patch.streamingEnabled;
    if (patch.notificationsEnabled !== undefined) update.notifications_enabled = patch.notificationsEnabled;
    if (patch.keyboardShortcutsEnabled !== undefined) update.keyboard_shortcuts_enabled = patch.keyboardShortcutsEnabled;
    const { data, error } = await supabase.from('user_preferences').upsert(update).select().single();
    if (error || !data) throw new Error(error?.message ?? 'updatePreferences failed');
    return rowToPreferences(data);
  }

  // ─── Label join helpers ───────────────────────────────────────────────────

  private async hydrateLabels(taskIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (taskIds.length === 0) return result;
    const { data: joins, error: jErr } = await supabase.from('task_labels').select('task_id, label_id').in('task_id', taskIds);
    if (jErr || !joins || joins.length === 0) return result;
    const labelIds = [...new Set(joins.map((j) => j.label_id))];
    const { data: labels, error: lErr } = await supabase.from('labels').select('id, name').in('id', labelIds);
    if (lErr || !labels) return result;
    const labelNameMap = new Map<string, string>(labels.map((l) => [l.id, l.name]));
    for (const j of joins) {
      const name = labelNameMap.get(j.label_id);
      if (!name) continue;
      const arr = result.get(j.task_id) ?? [];
      arr.push(name);
      result.set(j.task_id, arr);
    }
    return result;
  }

  private async syncLabels(taskId: string, labels: string[]): Promise<void> {
    const labelIds: string[] = [];
    for (const name of labels) {
      const { data: existing } = await supabase.from('labels').select('id').eq('name', name).maybeSingle();
      if (existing) {
        labelIds.push(existing.id);
      } else {
        const { data, error } = await supabase.from('labels').insert({ name }).select().single();
        if (!error && data) labelIds.push(data.id);
      }
    }
    await supabase.from('task_labels').delete().eq('task_id', taskId);
    if (labelIds.length > 0) {
      await supabase.from('task_labels').insert(labelIds.map((label_id) => ({ task_id: taskId, label_id })));
    }
  }
}

// ─── Row mappers (snake_case → camelCase) ─────────────────────────────────────

function rowToTask(r: Record<string, unknown>): Task {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    title: r.title as string,
    description: (r.description as string | null) ?? undefined,
    notes: (r.notes as string | null) ?? undefined,
    priority: r.priority as Task['priority'],
    status: r.status as Task['status'],
    categoryId: (r.category_id as string | null) ?? null,
    labels: [],
    dueDate: (r.due_date as string | null) ?? null,
    reminderAt: (r.reminder_at as string | null) ?? null,
    estimatedMinutes: (r.estimated_minutes as number | null) ?? undefined,
    completedAt: (r.completed_at as string | null) ?? null,
    archivedAt: (r.archived_at as string | null) ?? null,
    order: (r.order as number) ?? 0,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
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
    pinned: (r.pinned as boolean) ?? false,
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

function rowToPreferences(r: Record<string, unknown>): UserPreferences {
  return {
    userId: (r.user_id as string) ?? '',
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
