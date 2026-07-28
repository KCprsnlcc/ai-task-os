/**
 * AgentPlugin
 *
 * Extension point for future agents (Calendar, Email, Notes, GitHub, Slack,
 * etc.). A plugin contributes tools (and optionally memory/context hooks) to
 * the shared orchestration pipeline without modifying the core harness.
 *
 * The Agent loads plugins by registering their tools into the ToolRegistry.
 * Memory/context contributions are merged into the system prompt via the
 * plugin's `systemPromptSection()`.
 */

import type { Tool } from './types';

export interface AgentPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly tools: Tool[];
  /** Optional extra system-prompt section describing this plugin's domain. */
  systemPromptSection?: () => string;
}
