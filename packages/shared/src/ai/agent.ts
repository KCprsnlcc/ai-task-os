/**
 * Agent
 *
 * Top-level facade that composes the entire harness and exposes a single
 * `run()` entry point. This is what application code (web app, API, tests)
 * interacts with. It wires up sensible defaults but every dependency can be
 * overridden for testing.
 *
 * Architecture:
 *   ToolRegistry ← tools (+ plugin tools)
 *   PermissionManager ← policy
 *   Validator ← registry + permissions
 *   RetryManager
 *   Executor ← validator + retry + logger
 *   MemoryManager ← summariser
 *   ContextBuilder
 *   PromptBuilder ← registry
 *   ResponseParser
 *   ResponseFormatter
 *   ErrorRecovery
 *   Dispatcher ← all of the above + LLMClient
 *   Agent ← dispatcher + registry (plugin loading)
 */

import type { LLMClient, ExecutionLogger, TaskService } from './types';
import type { StreamingEvent } from './streaming/streaming-manager';
import { ToolRegistry } from './registry/tool-registry';
import { DefaultPermissionManager, defaultPolicy } from './permissions/permission-manager';
import { Validator } from './validator/validator';
import { RetryManager } from './retry/retry-manager';
import { Executor } from './executor/executor';
import { MemoryManager, type Summariser } from './memory/memory-manager';
import { ContextBuilder } from './context/context-builder';
import { PromptBuilder } from './prompts/prompt-builder';
import { ResponseParser } from './parser/response-parser';
import { ResponseFormatter } from './formatter/response-formatter';
import { ErrorRecovery } from './error/error-recovery';
import { Dispatcher, type DispatchRequest, type DispatchResult } from './dispatcher/dispatcher';
import { allTools } from './tools';
import type { AgentPlugin } from './plugin';
import { NoopExecutionLogger } from './telemetry/telemetry';

export interface AgentOptions {
  llm: LLMClient;
  logger?: ExecutionLogger;
  summariser?: Summariser;
  /** Extra tools beyond the built-in set (e.g. plugin-contributed). */
  extraTools?: Parameters<ToolRegistry['register']>[0][];
  plugins?: AgentPlugin[];
  maxTurns?: number;
}

export class Agent {
  readonly registry: ToolRegistry;
  private readonly dispatcher: Dispatcher;
  private readonly memory: MemoryManager;
  private readonly loadedPlugins: AgentPlugin[] = [];

  constructor(opts: AgentOptions) {
    this.registry = new ToolRegistry([...allTools, ...(opts.extraTools ?? [])]);

    // Load plugin tools.
    for (const plugin of opts.plugins ?? []) {
      this.loadPlugin(plugin);
    }

    const permissions = new DefaultPermissionManager(defaultPolicy);
    const validator = new Validator(this.registry, permissions);
    const retry = new RetryManager();
    const logger = opts.logger ?? new NoopExecutionLogger();
    const executor = new Executor({ validator, retry, logger });

    const summariser: Summariser = opts.summariser ?? {
      async summarise(messages) {
        const lines = messages.map((m) => `${m.role}: ${m.content.slice(0, 200)}`);
        return `Summary of ${messages.length} earlier messages:\n${lines.join('\n')}`;
      },
    };
    this.memory = new MemoryManager(summariser);

    const context = new ContextBuilder();
    const prompts = new PromptBuilder(this.registry);
    const parser = new ResponseParser();
    const formatter = new ResponseFormatter();
    const recovery = new ErrorRecovery();

    this.dispatcher = new Dispatcher({
      llm: opts.llm,
      registry: this.registry,
      memory: this.memory,
      context,
      prompts,
      executor,
      parser,
      formatter,
      recovery,
      logger,
      maxTurns: opts.maxTurns,
    });
  }

  /** Register a plugin's tools and track it for prompt enrichment. */
  loadPlugin(plugin: AgentPlugin): void {
    if (this.loadedPlugins.some((p) => p.id === plugin.id)) {
      throw new Error(`Plugin already loaded: ${plugin.id}`);
    }
    for (const tool of plugin.tools) this.registry.register(tool);
    this.loadedPlugins.push(plugin);
  }

  /** Expose loaded plugins (the PromptBuilder could merge their sections). */
  plugins(): readonly AgentPlugin[] {
    return this.loadedPlugins;
  }

  /** Reset conversation memory (e.g. when switching conversations). */
  resetMemory(): void {
    this.memory.reset();
  }

  /** Load conversation history into memory before a run. */
  loadHistory(messages: import('../schemas/domain').Message[]): void {
    this.memory.loadHistory(messages);
  }

  /**
   * Run a single user turn through the full agent flow.
   * Returns the assistant's final text plus structured execution metadata.
   */
  async run(
    userId: string,
    conversationId: string,
    userText: string,
    service: TaskService,
    onStream?: (e: StreamingEvent) => void,
    signal?: AbortSignal,
  ): Promise<DispatchResult> {
    const req: DispatchRequest = {
      userId,
      conversationId,
      userText,
      service,
      onStream,
      signal,
    };
    return this.dispatcher.dispatch(req);
  }
}
