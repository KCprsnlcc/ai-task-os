/**
 * InMemoryTaskService
 *
 * A complete, deterministic `TaskService` implementation backed by an in-memory
 * `Map`. Used by:
 *  - the Vitest harness/tool tests (no network, no Supabase)
 *
 * It is NOT a production datastore and is never used at runtime. It enforces
 * per-user scoping (data is partitioned by userId) and mimics the behaviour of
 * the Supabase-backed implementation so tests are representative.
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

interface UserStore {
  tasks: Map<string, Task>;
  categories: Map<string, Category>;
  labels: Map<string, Label>;
  conversations: Map<string, Conversation>;
  messages: Message[];
  toolCalls: ToolCall[];
  executionLogs: ExecutionLog[];
  notifications: Map<string, Notification>;
  activityLogs: ActivityLog[];
  preferences: UserPreferences;
  seq: number;
}

export class InMemoryTaskService implements TaskService {
  private readonly users = new Map<string, UserStore>();

  private store(userId: string): UserStore {
    let s = this.users.get(userId);
    if (!s) {
      s = {
        tasks: new Map(),
        categories: new Map(),
        labels: new Map(),
        conversations: new Map(),
        messages: [],
        toolCalls: [],
        executionLogs: [],
        notifications: new Map(),
        activityLogs: [],
        preferences: {
          userId,
          theme: 'system',
          defaultPriority: 'medium',
          defaultView: 'today',
          aiModel: 'openai/gpt-4o-mini',
          streamingEnabled: true,
          notificationsEnabled: true,
          keyboardShortcutsEnabled: true,
        },
        seq: 0,
      };
      this.users.set(userId, s);
    }
    return s;
  }

  private id(s: UserStore, prefix: string): string {
    s.seq++;
    return `${prefix}_${s.seq}`;
  }

  // ─── Tasks ───────────────────────────────────────────────────────────────

  async createTask(userId: string, input: TaskCreateInput): Promise<Task> {
    const s = this.store(userId);
    const now = new Date().toISOString();
    const task: Task = {
      id: this.id(s, 'task'),
      userId,
      title: input.title,
      description: input.description,
      notes: input.notes,
      priority: input.priority ?? 'medium',
      status: input.status ?? 'active',
      categoryId: input.categoryId ?? null,
      labels: input.labels ?? [],
      dueDate: input.dueDate ?? null,
      reminderAt: input.reminderAt ?? null,
      estimatedMinutes: input.estimatedMinutes,
      completedAt: null,
      archivedAt: null,
      order: input.order ?? s.tasks.size,
      createdAt: now,
      updatedAt: now,
    };
    s.tasks.set(task.id, task);
    return { ...task };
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
    const s = this.store(userId);
    const t = s.tasks.get(id);
    return t ? { ...t } : null;
  }

  async getTasks(userId: string, query?: TaskQuery): Promise<Task[]> {
    const s = this.store(userId);
    let tasks = [...s.tasks.values()];
    if (query?.status) tasks = tasks.filter((t) => t.status === query.status);
    if (query?.priority) tasks = tasks.filter((t) => t.priority === query.priority);
    if (query?.categoryId !== undefined) tasks = tasks.filter((t) => t.categoryId === query.categoryId);
    if (query?.labels?.length) tasks = tasks.filter((t) => query.labels!.every((l) => t.labels.includes(l)));
    if (query?.dueBefore) tasks = tasks.filter((t) => t.dueDate !== null && t.dueDate! <= query.dueBefore!);
    if (query?.dueAfter) tasks = tasks.filter((t) => t.dueDate !== null && t.dueDate! >= query.dueAfter!);
    if (query?.search) {
      const q = query.search.toLowerCase();
      tasks = tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.description?.toLowerCase().includes(q) ?? false) ||
          (t.notes?.toLowerCase().includes(q) ?? false),
      );
    }
    if (query?.sortField) {
      const field = query.sortField;
      const dir = query.sortDirection === 'desc' ? -1 : 1;
      tasks.sort((a, b) => dir * compareField(a, b, field));
    }
    if (query?.limit) tasks = tasks.slice(0, query.limit);
    return tasks.map((t) => ({ ...t }));
  }

  async updateTask(userId: string, input: TaskUpdateInput): Promise<Task> {
    const s = this.store(userId);
    const existing = s.tasks.get(input.id);
    if (!existing) throw new Error(`Task not found: ${input.id}`);
    const { id: _id, ...patch } = input;
    void _id;
    const updated: Task = { ...existing, ...patch, updatedAt: new Date().toISOString() };
    s.tasks.set(existing.id, updated);
    return { ...updated };
  }

  async deleteTask(userId: string, id: string): Promise<void> {
    const s = this.store(userId);
    if (!s.tasks.delete(id)) throw new Error(`Task not found: ${id}`);
  }

  async completeTask(userId: string, id: string): Promise<Task> {
    return this.setStatus(userId, id, 'completed', { completedAt: new Date().toISOString(), archivedAt: null });
  }

  async uncompleteTask(userId: string, id: string): Promise<Task> {
    return this.setStatus(userId, id, 'active', { completedAt: null });
  }

  async archiveTask(userId: string, id: string): Promise<Task> {
    return this.setStatus(userId, id, 'archived', { archivedAt: new Date().toISOString() });
  }

  async restoreTask(userId: string, id: string): Promise<Task> {
    return this.setStatus(userId, id, 'active', { archivedAt: null });
  }

  async duplicateTask(userId: string, id: string): Promise<Task> {
    const s = this.store(userId);
    const existing = s.tasks.get(id);
    if (!existing) throw new Error(`Task not found: ${id}`);
    const { id: _id, userId: _u, createdAt: _c, updatedAt: _up, ...rest } = existing;
    void _id; void _u; void _c; void _up;
    return this.createTask(userId, { ...rest, title: `Copy of ${existing.title}` });
  }

  private setStatus(
    userId: string,
    id: string,
    status: Task['status'],
    extra: Partial<Task>,
  ): Task {
    const s = this.store(userId);
    const existing = s.tasks.get(id);
    if (!existing) throw new Error(`Task not found: ${id}`);
    const updated: Task = { ...existing, status, ...extra, updatedAt: new Date().toISOString() };
    s.tasks.set(id, updated);
    return { ...updated };
  }

  // ─── Bulk ────────────────────────────────────────────────────────────────

  async bulkComplete(userId: string, ids: string[]): Promise<{ updated: number }> {
    let n = 0;
    for (const id of ids) {
      try {
        await this.completeTask(userId, id);
        n++;
      } catch {
        /* skip missing */
      }
    }
    return { updated: n };
  }

  async bulkDelete(userId: string, ids: string[]): Promise<{ deleted: number }> {
    let n = 0;
    for (const id of ids) {
      try {
        await this.deleteTask(userId, id);
        n++;
      } catch {
        /* skip missing */
      }
    }
    return { deleted: n };
  }

  async bulkArchive(userId: string, ids: string[]): Promise<{ updated: number }> {
    let n = 0;
    for (const id of ids) {
      try {
        await this.archiveTask(userId, id);
        n++;
      } catch {
        /* skip missing */
      }
    }
    return { updated: n };
  }

  async bulkAssignLabels(userId: string, ids: string[], labels: string[]): Promise<{ updated: number }> {
    let n = 0;
    for (const id of ids) {
      const t = await this.getTask(userId, id);
      if (!t) continue;
      const merged = [...new Set([...t.labels, ...labels])];
      await this.updateTask(userId, { id, labels: merged });
      n++;
    }
    return { updated: n };
  }

  async bulkChangeCategory(userId: string, ids: string[], categoryId: string | null): Promise<{ updated: number }> {
    let n = 0;
    for (const id of ids) {
      try {
        await this.updateTask(userId, { id, categoryId });
        n++;
      } catch {
        /* skip */
      }
    }
    return { updated: n };
  }

  async bulkChangePriority(userId: string, ids: string[], priority: Task['priority']): Promise<{ updated: number }> {
    let n = 0;
    for (const id of ids) {
      try {
        await this.updateTask(userId, { id, priority });
        n++;
      } catch {
        /* skip */
      }
    }
    return { updated: n };
  }

  // ─── Categories & labels ──────────────────────────────────────────────────

  async listCategories(userId: string): Promise<Category[]> {
    return [...this.store(userId).categories.values()].map((c) => ({ ...c }));
  }

  async listLabels(userId: string): Promise<Label[]> {
    return [...this.store(userId).labels.values()].map((l) => ({ ...l }));
  }

  async createCategory(userId: string, input: { name: string; color?: string }): Promise<Category> {
    const s = this.store(userId);
    const now = new Date().toISOString();
    const category: Category = {
      id: this.id(s, 'cat'),
      userId,
      name: input.name,
      color: input.color,
      createdAt: now,
      updatedAt: now,
    };
    s.categories.set(category.id, category);
    return { ...category };
  }

  async updateCategory(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Category> {
    const s = this.store(userId);
    const existing = s.categories.get(id);
    if (!existing) throw new Error(`Category not found: ${id}`);
    const updated: Category = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      updatedAt: new Date().toISOString(),
    };
    s.categories.set(id, updated);
    return { ...updated };
  }

  async deleteCategory(userId: string, id: string): Promise<void> {
    const s = this.store(userId);
    if (!s.categories.delete(id)) throw new Error(`Category not found: ${id}`);
  }

  async createLabel(userId: string, input: { name: string; color?: string }): Promise<Label> {
    const s = this.store(userId);
    const label: Label = {
      id: this.id(s, 'label'),
      userId,
      name: input.name,
      color: input.color,
      createdAt: new Date().toISOString(),
    };
    s.labels.set(label.id, label);
    return { ...label };
  }

  async updateLabel(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Label> {
    const s = this.store(userId);
    const existing = s.labels.get(id);
    if (!existing) throw new Error(`Label not found: ${id}`);
    const updated: Label = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
    };
    s.labels.set(id, updated);
    return { ...updated };
  }

  async deleteLabel(userId: string, id: string): Promise<void> {
    const s = this.store(userId);
    if (!s.labels.delete(id)) throw new Error(`Label not found: ${id}`);
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  async getAnalytics(userId: string): Promise<Analytics> {
    const s = this.store(userId);
    const tasks = [...s.tasks.values()];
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
    const streakDays = computeStreak(tasks);
    const completionTimes = tasks
      .filter((t) => t.completedAt && t.createdAt)
      .map((t) => (new Date(t.completedAt!).getTime() - new Date(t.createdAt).getTime()) / 60_000);
    const averageCompletionMinutes = completionTimes.length
      ? completionTimes.reduce((a, b) => a + b, 0) / completionTimes.length
      : 0;
    return {
      completedToday,
      completedThisWeek,
      completedThisMonth,
      productivityScore,
      streakDays,
      averageCompletionMinutes,
      totalActive: active,
      totalOverdue: overdue,
    };
  }

  // ─── Conversations & messages ─────────────────────────────────────────────

  async createConversation(userId: string, title = 'New conversation'): Promise<Conversation> {
    const s = this.store(userId);
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: this.id(s, 'conv'),
      userId,
      title,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
    s.conversations.set(conv.id, conv);
    return { ...conv };
  }

  async listConversations(userId: string): Promise<Conversation[]> {
    return [...this.store(userId).conversations.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({ ...c }));
  }

  async getConversation(userId: string, id: string): Promise<Conversation | null> {
    const c = this.store(userId).conversations.get(id);
    return c ? { ...c } : null;
  }

  async updateConversation(userId: string, id: string, patch: Partial<Pick<Conversation, 'title' | 'pinned'>>): Promise<Conversation> {
    const s = this.store(userId);
    const existing = s.conversations.get(id);
    if (!existing) throw new Error(`Conversation not found: ${id}`);
    const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() };
    s.conversations.set(id, updated);
    return { ...updated };
  }

  async deleteConversation(userId: string, id: string): Promise<void> {
    const s = this.store(userId);
    s.conversations.delete(id);
    s.messages = s.messages.filter((m) => m.conversationId !== id);
  }

  async listMessages(userId: string, conversationId: string): Promise<Message[]> {
    return this.store(userId)
      .messages.filter((m) => m.conversationId === conversationId)
      .map((m) => ({ ...m }));
  }

  async appendMessage(userId: string, msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    const s = this.store(userId);
    const m: Message = { ...msg, id: this.id(s, 'msg'), createdAt: new Date().toISOString() };
    s.messages.push(m);
    if (msg.role === 'user') {
      const conv = s.conversations.get(msg.conversationId);
      if (conv && conv.title === 'New conversation') {
        conv.title = msg.content.slice(0, 40) || 'New conversation';
        conv.updatedAt = new Date().toISOString();
      }
    }
    return { ...m };
  }

  // ─── Observability ────────────────────────────────────────────────────────

  async recordToolCall(userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall> {
    const s = this.store(userId);
    const rec: ToolCall = { ...call, id: this.id(s, 'tc') };
    s.toolCalls.push(rec);
    return { ...rec };
  }

  async recordExecutionLog(userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog> {
    const s = this.store(userId);
    const rec: ExecutionLog = { ...log, id: this.id(s, 'log') };
    s.executionLogs.push(rec);
    return { ...rec };
  }

  // ─── Notifications ──────────────────────────────────────────────────────────

  async listNotifications(userId: string): Promise<Notification[]> {
    return [...this.store(userId).notifications.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => ({ ...n }));
  }

  async createNotification(userId: string, input: { kind: NotificationKind; title: string; body?: string }): Promise<Notification> {
    const s = this.store(userId);
    const n: Notification = {
      id: this.id(s, 'notif'),
      userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      read: false,
      createdAt: new Date().toISOString(),
    };
    s.notifications.set(n.id, n);
    return { ...n };
  }

  async markNotificationRead(userId: string, id: string, read: boolean): Promise<Notification> {
    const s = this.store(userId);
    const existing = s.notifications.get(id);
    if (!existing) throw new Error(`Notification not found: ${id}`);
    const updated: Notification = { ...existing, read };
    s.notifications.set(id, updated);
    return { ...updated };
  }

  async deleteNotification(userId: string, id: string): Promise<void> {
    const s = this.store(userId);
    if (!s.notifications.delete(id)) throw new Error(`Notification not found: ${id}`);
  }

  // ─── Activity logs ──────────────────────────────────────────────────────────

  async logActivity(userId: string, input: { action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<ActivityLog> {
    const s = this.store(userId);
    const log: ActivityLog = {
      id: this.id(s, 'act'),
      userId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata,
      createdAt: new Date().toISOString(),
    };
    s.activityLogs.push(log);
    return { ...log };
  }

  async listActivityLogs(userId: string, limit = 50): Promise<ActivityLog[]> {
    return [...this.store(userId).activityLogs]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((l) => ({ ...l }));
  }

  // ─── Execution observability (reads) ────────────────────────────────────────

  async listExecutionLogs(userId: string, limit = 50): Promise<ExecutionLog[]> {
    return [...this.store(userId).executionLogs]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit)
      .map((l) => ({ ...l }));
  }

  async listToolCalls(userId: string, limit = 50): Promise<ToolCall[]> {
    return [...this.store(userId).toolCalls]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit)
      .map((t) => ({ ...t }));
  }

  // ─── Preferences ──────────────────────────────────────────────────────────

  async getPreferences(userId: string): Promise<UserPreferences> {
    return { ...this.store(userId).preferences };
  }

  async updatePreferences(userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const s = this.store(userId);
    s.preferences = { ...s.preferences, ...patch };
    return { ...s.preferences };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function compareField(a: Task, b: Task, field: NonNullable<TaskQuery['sortField']>): number {
  switch (field) {
    case 'dueDate': {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    }
    case 'priority': {
      const w: Record<Task['priority'], number> = { low: 1, medium: 2, high: 3, urgent: 4 };
      return w[a.priority] - w[b.priority];
    }
    case 'title':
      return a.title.localeCompare(b.title);
    case 'createdAt':
      return a.createdAt.localeCompare(b.createdAt);
    case 'updatedAt':
      return a.updatedAt.localeCompare(b.updatedAt);
  }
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
    } else {
      break;
    }
  }
  return streak;
}
