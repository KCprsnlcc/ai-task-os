/**
 * ToolRegistry
 *
 * Owns the set of tools available to the agent. Plugins register additional
 * tools here without modifying the core harness. The registry exposes tools to
 * the LLM in the OpenAI function-calling JSON-Schema format.
 *
 * Responsibilities (single concern: tool catalogue):
 *  - register / unregister tools
 *  - lookup by name
 *  - emit LLMToolDefinition[] for prompt construction
 *  - emit a catalogue summary for system-prompt enrichment
 */

import type { Tool, LLMToolDefinition } from '../types';
import { zodToJsonSchema } from '../json-schema';

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(initial: Tool[] = []) {
    for (const t of initial) this.register(t);
  }

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  /** OpenAI-style function definitions for the LLM `tools` parameter. */
  toLLMTools(): LLMToolDefinition[] {
    return this.list().map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: zodToJsonSchema(t.inputSchema),
      },
    }));
  }

  /** A compact catalogue used to enrich the system prompt. */
  catalogueSummary(): string {
    return this.list()
      .map((t) => `- ${t.name} (${t.permission}): ${t.description}`)
      .join('\n');
  }
}
