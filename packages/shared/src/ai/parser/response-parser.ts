/**
 * ResponseParser
 *
 * Single concern: extract structured tool calls from an LLM completion and
 * parse their JSON arguments safely. Does NOT validate against tool schemas
 * (that is the Validator's job). Returns parsed calls or a parse error.
 */

import type { LLMCompletionResponse, LLMToolCall } from '../types';

export interface ParsedToolCall {
  id: string;
  name: string;
  arguments: unknown;
  /** Raw arguments string, preserved for telemetry/duplicate detection. */
  rawArguments: string;
  parseError?: string;
}

export class ResponseParser {
  parse(response: LLMCompletionResponse): {
    toolCalls: ParsedToolCall[];
    content: string;
  } {
    const content = response.message.content ?? '';
    const rawCalls = response.message.toolCalls ?? [];
    const toolCalls: ParsedToolCall[] = rawCalls.map((c) => this.parseOne(c));
    return { toolCalls, content };
  }

  private parseOne(call: LLMToolCall): ParsedToolCall {
    const rawArguments = call.arguments ?? '';
    if (rawArguments.trim() === '') {
      return { id: call.id, name: call.name, arguments: {}, rawArguments };
    }
    try {
      return { id: call.id, name: call.name, arguments: JSON.parse(rawArguments), rawArguments };
    } catch (err) {
      return {
        id: call.id,
        name: call.name,
        arguments: {},
        rawArguments,
        parseError: err instanceof Error ? err.message : 'Invalid JSON arguments',
      };
    }
  }
}
