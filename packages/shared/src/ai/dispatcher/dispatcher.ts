/**
 * Dispatcher
 *
 * The orchestration engine. It composes every harness module into the agent
 * execution flow:
 *
 *   user request
 *     → MemoryManager.snapshot
 *     → ContextBuilder.build
 *     → LLMClient.complete (streaming or not)
 *     → ResponseParser.parse
 *     → for each tool call: Executor.execute (validate → permission → retry → timeout → log)
 *     → feed tool results back as tool-role messages
 *     → repeat (agentic loop, capped at maxTurns)
 *     → ResponseFormatter.format
 *     → emit telemetry
 *
 * The Dispatcher is the only module that knows about the full flow; every
 * individual step remains independently testable through its own module.
 */

import type {
  LLMClient,
  ToolContext,
  ExecutionLogger,
  TaskService,
} from '../types';
import type { ToolRegistry } from '../registry/tool-registry';
import type { MemoryManager } from '../memory/memory-manager';
import type { ContextBuilder } from '../context/context-builder';
import type { PromptBuilder } from '../prompts/prompt-builder';
import type { Executor, ExecutionResult } from '../executor/executor';
import type { ResponseParser, ParsedToolCall } from '../parser/response-parser';
import type { ResponseFormatter } from '../formatter/response-formatter';
import type { ErrorRecovery } from '../error/error-recovery';
import { StreamingManager, type StreamingEvent } from '../streaming/streaming-manager';
import { estimateCostUsd } from '../telemetry/telemetry';
import type { Message, ToolCall } from '../../schemas/domain';

export interface DispatchRequest {
  userId: string;
  conversationId: string;
  userText: string;
  service: TaskService;
  signal?: AbortSignal;
  /** Streaming callback (UI). When omitted, the run is non-streaming. */
  onStream?: (e: StreamingEvent) => void;
}

export interface DispatchResult {
  assistantText: string;
  toolCalls: ToolCall[];
  executionResults: ExecutionResult[];
  correlationId: string;
  turns: number;
  model: string;
  promptTokenCount?: number;
  completionTokenCount?: number;
  totalTokenCount?: number;
  estimatedCostUsd?: number;
}

export interface DispatcherDeps {
  llm: LLMClient;
  registry: ToolRegistry;
  memory: MemoryManager;
  context: ContextBuilder;
  prompts: PromptBuilder;
  executor: Executor;
  parser: ResponseParser;
  formatter: ResponseFormatter;
  recovery: ErrorRecovery;
  logger: ExecutionLogger;
  maxTurns?: number;
}

export class Dispatcher {
  constructor(private readonly deps: DispatcherDeps) {}

  async dispatch(req: DispatchRequest): Promise<DispatchResult> {
    const correlationId = `corr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const maxTurns = this.deps.maxTurns ?? 10;
    const stream = this.deps.registry.toLLMTools();
    const tools = stream;

    // 1. Persist the user message into memory + service.
    const userMessage: Message = {
      id: `m_${Date.now()}_u`,
      conversationId: req.conversationId,
      role: 'user',
      content: req.userText,
      toolCalls: [],
      createdAt: new Date().toISOString(),
    };
    this.deps.memory.appendMessage(userMessage);
    await req.service.appendMessage(req.userId, omitId(userMessage)).catch(() => undefined);

    const streaming = req.onStream ? new StreamingManager(req.onStream) : undefined;
    const allResults: ExecutionResult[] = [];
    const allToolCalls: ToolCall[] = [];
    let totalPrompt = 0;
    let totalCompletion = 0;
    let lastModel = this.deps.llm.model;
    let assistantText = '';
    let turns = 0;

    const ctx: ToolContext = {
      userId: req.userId,
      service: req.service,
      correlationId,
      signal: req.signal,
      onProgress: (e) => streaming?.toolEvent({ type: 'tool', toolName: e.toolName, status: e.stage, message: e.message }),
    };

    // Agentic loop: call model → execute tools → feed results back → repeat.
    const seenCalls = new Set<string>();
    while (turns < maxTurns) {
      turns++;
      await this.deps.memory.compactIfNeeded();
      const snapshot = this.deps.memory.snapshot(this.deps.prompts.build());
      const messages = this.deps.context.build(snapshot);

      const response = await this.deps.llm.complete({
        model: this.deps.llm.model,
        messages,
        tools,
        stream: !!streaming,
        onDelta: (delta) => streaming?.pushDelta(delta),
        signal: req.signal,
      });

      totalPrompt += response.promptTokenCount ?? 0;
      totalCompletion += response.completionTokenCount ?? 0;
      lastModel = response.model;

      const parsed = this.deps.parser.parse(response);
      assistantText = parsed.content || assistantText;

      if (parsed.toolCalls.length === 0) {
        // No tool calls → final answer.
        streaming?.done();
        break;
      }

      // Tool calls requested → pause streaming, execute, then resume next turn.
      streaming?.pauseForTools();

      // Persist the assistant message that requested tool calls.
      const assistantMessage: Message = {
        id: `m_${Date.now()}_a`,
        conversationId: req.conversationId,
        role: 'assistant',
        content: parsed.content,
        toolCalls: parsed.toolCalls.map((c) => c.id),
        createdAt: new Date().toISOString(),
      };
      this.deps.memory.appendMessage(assistantMessage);

      const recentCalls = new Set<string>();
      let turnHadFailure = false;
      let allDuplicates = true;

      for (const call of parsed.toolCalls) {
        if (call.parseError) {
          // Feed parse error back to model rather than executing.
          this.deps.memory.appendMessage(toolResultMessage(req.conversationId, call, `Invalid JSON: ${call.parseError}`));
          turnHadFailure = true;
          allDuplicates = false;
          continue;
        }
        const callKey = `${call.name}:${JSON.stringify(call.arguments)}`;
        if (seenCalls.has(callKey)) {
          // Skip duplicate tool call — tell the model it was already done.
          this.deps.memory.appendMessage(
            toolResultMessage(req.conversationId, call, `Already executed: ${call.name}. Do not repeat the same tool call.`),
          );
          continue;
        }
        seenCalls.add(callKey);
        allDuplicates = false;
        const result = await this.deps.executor.execute(call.name, call.arguments, ctx, recentCalls);
        recentCalls.add(callKey);
        allResults.push(result);
        const recorded = toToolCallRecord(call, result, correlationId);
        allToolCalls.push(recorded);
        this.deps.memory.recordToolCall(recorded);

        if (!result.ok) {
          const action = this.deps.recovery.classify(result, call);
          if (action.kind === 'retry_with_feedback') {
            this.deps.memory.appendMessage(toolResultMessage(req.conversationId, call, action.feedback));
          } else {
            this.deps.memory.appendMessage(toolResultMessage(req.conversationId, call, result.error));
          }
          turnHadFailure = true;
        } else {
          this.deps.memory.appendMessage(
            toolResultMessage(req.conversationId, call, JSON.stringify(result.result)),
          );
        }
      }

      streaming?.resume();

      // If every call failed validation/parse, stop to avoid a tight loop.
      if (turnHadFailure && allResults.slice(-parsed.toolCalls.length).every((r) => !r.ok)) {
        streaming?.done();
        break;
      }
      // If every call was a duplicate, the model is stuck in a loop — stop.
      if (allDuplicates) {
        streaming?.done();
        break;
      }
      // Loop continues: model gets tool results and produces the next turn.
    }

    // 2. Format the final confirmation.
    const finalText = this.deps.formatter.format(assistantText, allResults);
    assistantText = finalText;

    // 3. Persist the final assistant message.
    const finalMessage: Message = {
      id: `m_${Date.now()}_f`,
      conversationId: req.conversationId,
      role: 'assistant',
      content: finalText,
      toolCalls: [],
      createdAt: new Date().toISOString(),
    };
    this.deps.memory.appendMessage(finalMessage);
    await req.service.appendMessage(req.userId, omitId(finalMessage)).catch(() => undefined);

    // 4. Telemetry.
    const cost = estimateCostUsd(totalPrompt, totalCompletion);
    const telemetryEvent = {
      correlationId,
      timestamp: new Date().toISOString(),
      latencyMs: 0, // filled by caller if desired
      model: lastModel,
      selectedTool: allToolCalls.at(-1)?.toolName,
      arguments: allToolCalls.at(-1)?.arguments,
      result: allResults.at(-1)?.ok ? (allResults.at(-1) as { result: unknown }).result : undefined,
      error: allResults.find((r) => !r.ok)?.error,
      retryCount: allResults.reduce((s, r) => s + (r.attempts - 1), 0),
      promptTokenCount: totalPrompt || undefined,
      completionTokenCount: totalCompletion || undefined,
      totalTokenCount: (totalPrompt + totalCompletion) || undefined,
      estimatedCostUsd: cost,
    };
    this.deps.logger.log(telemetryEvent);
    await this.deps.logger.recordExecutionLog?.(req.userId, telemetryEvent).catch(() => undefined);

    return {
      assistantText: finalText,
      toolCalls: allToolCalls,
      executionResults: allResults,
      correlationId,
      turns,
      model: lastModel,
      promptTokenCount: totalPrompt || undefined,
      completionTokenCount: totalCompletion || undefined,
      totalTokenCount: (totalPrompt + totalCompletion) || undefined,
      estimatedCostUsd: cost,
    };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function omitId(m: Message): Omit<Message, 'id' | 'createdAt'> {
  const { id: _id, createdAt: _c, ...rest } = m;
  void _id;
  void _c;
  return rest;
}

function toolResultMessage(conversationId: string, call: ParsedToolCall, content: string): Message {
  return {
    id: `m_${Date.now()}_t_${call.id}`,
    conversationId,
    role: 'tool',
    content,
    toolCalls: [],
    createdAt: new Date().toISOString(),
  };
}

function toToolCallRecord(call: ParsedToolCall, result: ExecutionResult, correlationId: string): ToolCall {
  return {
    id: call.id,
    conversationId: undefined,
    messageId: undefined,
    toolName: call.name,
    arguments: (call.arguments as Record<string, unknown>) ?? {},
    result: result.ok ? (result as { result: unknown }).result : undefined,
    status: result.ok ? 'success' : 'failed',
    error: result.ok ? undefined : result.error,
    correlationId,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: result.durationMs,
    retryCount: Math.max(0, result.attempts - 1),
  };
}
