/**
 * Core harness interfaces.
 *
 * These are the dependency-injection seams that keep the AI harness decoupled
 * from any concrete runtime (React, Node, Supabase, localStorage). Every module
 * depends on these interfaces, never on implementations.
 *
 * - `TaskService`: the business-logic boundary. Tools call this; they never
 *   touch React state, Zustand, the DOM, localStorage, or SQL.
 * - `LLMClient`: the language-model boundary. OpenRouter and the deterministic
 *   mock both implement this.
 * - `Tool`: a single capability exposed to the LLM.
 * - `ToolContext`: everything a tool needs at execution time (service, user,
 *   correlation id, telemetry hooks).
 */

import type { z } from 'zod';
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

// Re-export domain types so harness modules can import them from this barrel.
export type {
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
};

// ─── TaskService ─────────────────────────────────────────────────────────────

/**
 * The persistence + business-logic boundary for tasks and related entities.
 *
 * Implementations:
 * - `apps/api`: Supabase-backed, server-side.
 * - `apps/web`: HTTP client that calls the API (via TanStack Query).
 * - tests: in-memory implementation.
 *
 * Every method is scoped to a `userId` so the harness cannot leak data across
 * users. Implementations are expected to enforce RLS / auth on their own side.
 */
export interface TaskService {
  // Tasks
  createTask(userId: string, input: TaskCreateInput): Promise<Task>;
  bulkCreate(userId: string, inputs: TaskCreateInput[]): Promise<{ created: number; tasks: Task[] }>;
  getTask(userId: string, id: string): Promise<Task | null>;
  getTasks(userId: string, query?: TaskQuery): Promise<Task[]>;
  updateTask(userId: string, input: TaskUpdateInput): Promise<Task>;
  deleteTask(userId: string, id: string): Promise<void>;
  completeTask(userId: string, id: string): Promise<Task>;
  uncompleteTask(userId: string, id: string): Promise<Task>;
  archiveTask(userId: string, id: string): Promise<Task>;
  restoreTask(userId: string, id: string): Promise<Task>;
  duplicateTask(userId: string, id: string): Promise<Task>;

  // Bulk
  bulkComplete(userId: string, ids: string[]): Promise<{ updated: number }>;
  bulkDelete(userId: string, ids: string[]): Promise<{ deleted: number }>;
  bulkArchive(userId: string, ids: string[]): Promise<{ updated: number }>;
  bulkAssignLabels(userId: string, ids: string[], labels: string[]): Promise<{ updated: number }>;
  bulkChangeCategory(userId: string, ids: string[], categoryId: string | null): Promise<{ updated: number }>;
  bulkChangePriority(userId: string, ids: string[], priority: Task['priority']): Promise<{ updated: number }>;

  // Categories & labels
  listCategories(userId: string): Promise<Category[]>;
  listLabels(userId: string): Promise<Label[]>;
  createCategory(userId: string, input: { name: string; color?: string }): Promise<Category>;
  updateCategory(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Category>;
  deleteCategory(userId: string, id: string): Promise<void>;
  createLabel(userId: string, input: { name: string; color?: string }): Promise<Label>;
  updateLabel(userId: string, id: string, patch: { name?: string; color?: string }): Promise<Label>;
  deleteLabel(userId: string, id: string): Promise<void>;

  // Analytics
  getAnalytics(userId: string): Promise<Analytics>;

  // Conversations & messages
  createConversation(userId: string, title?: string): Promise<Conversation>;
  listConversations(userId: string): Promise<Conversation[]>;
  getConversation(userId: string, id: string): Promise<Conversation | null>;
  updateConversation(
    userId: string,
    id: string,
    patch: Partial<Pick<Conversation, 'title' | 'pinned'>>,
  ): Promise<Conversation>;
  deleteConversation(userId: string, id: string): Promise<void>;
  listMessages(userId: string, conversationId: string): Promise<Message[]>;
  appendMessage(userId: string, msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message>;

  // Observability persistence (best-effort)
  recordToolCall(userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall>;
  recordExecutionLog(userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog>;

  // Notifications
  listNotifications(userId: string): Promise<Notification[]>;
  createNotification(userId: string, input: { kind: NotificationKind; title: string; body?: string }): Promise<Notification>;
  markNotificationRead(userId: string, id: string, read: boolean): Promise<Notification>;
  deleteNotification(userId: string, id: string): Promise<void>;

  // Activity logs
  logActivity(userId: string, input: { action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<ActivityLog>;
  listActivityLogs(userId: string, limit?: number): Promise<ActivityLog[]>;

  // Execution observability (reads — writes already exist)
  listExecutionLogs(userId: string, limit?: number): Promise<ExecutionLog[]>;
  listToolCalls(userId: string, limit?: number): Promise<ToolCall[]>;

  // Preferences
  getPreferences(userId: string): Promise<UserPreferences>;
  updatePreferences(userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences>;
}

export interface TaskQuery {
  status?: Task['status'];
  priority?: Task['priority'];
  categoryId?: string | null;
  labels?: string[];
  dueBefore?: string;
  dueAfter?: string;
  search?: string;
  sortField?: 'dueDate' | 'priority' | 'title' | 'createdAt' | 'updatedAt';
  sortDirection?: 'asc' | 'desc';
  limit?: number;
}

// ─── LLMClient ───────────────────────────────────────────────────────────────

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Optional name of the tool that produced a `tool`-role message. */
  toolName?: string;
  /** Optional tool-call id for `tool`-role messages. */
  toolCallId?: string;
  /** Tool calls emitted by an assistant message. */
  toolCalls?: LLMToolCall[];
}

export interface LLMToolCall {
  id: string;
  /** Tool name; must match a registered tool. */
  name: string;
  /** Raw JSON arguments string from the model. */
  arguments: string;
}

export interface LLMToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

export interface LLMCompletionRequest {
  model: string;
  messages: LLMMessage[];
  tools?: LLMToolDefinition[];
  temperature?: number;
  /** When true, the client streams deltas via `onDelta`. */
  stream?: boolean;
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LLMCompletionResponse {
  message: LLMMessage;
  model: string;
  promptTokenCount?: number;
  completionTokenCount?: number;
  totalTokenCount?: number;
  finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
}

/**
 * Provider-agnostic LLM boundary. `OpenRouterClient` (apps/api) and
 * `MockLLMClient` (tests/dev) both implement this.
 */
export interface LLMClient {
  complete(req: LLMCompletionRequest): Promise<LLMCompletionResponse>;
  readonly model: string;
}

// ─── Tool ────────────────────────────────────────────────────────────────────

export type ToolPermission =
  | 'read' // no state mutation
  | 'write' // single-entity mutation
  | 'bulk' // multi-entity mutation
  | 'destructive'; // irreversible (delete)

export interface ToolContext {
  userId: string;
  service: TaskService;
  correlationId: string;
  signal?: AbortSignal;
  /** Emit progress updates for streaming UI feedback. */
  onProgress?: (event: ToolProgressEvent) => void;
}

export interface ToolProgressEvent {
  toolName: string;
  stage: 'validated' | 'executing' | 'success' | 'failed';
  message?: string;
}

export interface Tool<TResult = unknown> {
  readonly name: string;
  readonly description: string;
  readonly permission: ToolPermission;
  /** Zod schema validating the tool's input arguments. */
  readonly inputSchema: z.ZodType<unknown>;
  /** Zod schema describing the tool's successful output. */
  readonly outputSchema: z.ZodType<unknown>;
  /** Human-readable examples for prompt enrichment / docs. */
  readonly examples: string[];
  /** Retry strategy override (falls back to RetryManager defaults). */
  readonly retry?: { maxAttempts: number; backoffMs: number };
  readonly execute: (args: unknown, ctx: ToolContext) => Promise<TResult>;
}

// ─── ExecutionLogger / Telemetry ─────────────────────────────────────────────

export interface TelemetryEvent {
  correlationId: string;
  timestamp: string;
  latencyMs: number;
  model: string;
  selectedTool?: string;
  arguments?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  retryCount: number;
  promptTokenCount?: number;
  completionTokenCount?: number;
  totalTokenCount?: number;
  estimatedCostUsd?: number;
}

export interface ExecutionLogger {
  log(event: TelemetryEvent): void;
  recordToolCall?(userId: string, call: Omit<ToolCall, 'id'>): Promise<ToolCall>;
  recordExecutionLog?(userId: string, log: Omit<ExecutionLog, 'id'>): Promise<ExecutionLog>;
}

// ─── PermissionManager ───────────────────────────────────────────────────────

export interface PermissionPolicy {
  /** Allow destructive tools (e.g. delete) without explicit confirmation. */
  allowDestructive: boolean;
  /** Allow bulk mutations. */
  allowBulk: boolean;
  /** Max entities a single bulk call may affect. */
  bulkMaxEntities: number;
}

export interface PermissionManager {
  policy: PermissionPolicy;
  /** Returns true if the tool+args are permitted under the current policy. */
  canExecute(tool: Tool, args: unknown): PermissionDecision;
}

export interface PermissionDecision {
  allowed: boolean;
  reason?: string;
  /** When true, the harness should surface a confirmation request to the user. */
  requiresConfirmation?: boolean;
}
