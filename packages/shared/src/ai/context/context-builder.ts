/**
 * ContextBuilder
 *
 * Single concern: turn a MemorySnapshot into the final `LLMMessage[]` array
 * sent to the model, including the system prompt, long-context summary,
 * application-state context, and recent errors. It does NOT call the model.
 */

import type { LLMMessage } from '../types';
import type { MemorySnapshot } from '../memory/memory-manager';

export class ContextBuilder {
  build(snapshot: MemorySnapshot): LLMMessage[] {
    const systemParts: string[] = [snapshot.system];

    if (snapshot.longContextSummary) {
      systemParts.push(
        `\n## Prior conversation summary\n${snapshot.longContextSummary}`,
      );
    }

    const appCtx = this.renderApplicationContext(snapshot);
    if (appCtx) {
      systemParts.push(`\n## Current application state\n${appCtx}`);
    }

    if (snapshot.recentErrors.length > 0) {
      systemParts.push(
        `\n## Recent errors to avoid repeating\n- ${snapshot.recentErrors.join('\n- ')}`,
      );
    }

    if (snapshot.preferences) {
      systemParts.push(
        `\n## User preferences\nTheme: ${snapshot.preferences.theme}. Default priority: ${snapshot.preferences.defaultPriority}. Default view: ${snapshot.preferences.defaultView}.`,
      );
    }

    const systemMessage: LLMMessage = { role: 'system', content: systemParts.join('\n') };
    return [systemMessage, ...snapshot.messages];
  }

  private renderApplicationContext(snapshot: MemorySnapshot): string {
    const lines: string[] = [];
    // Inject the current date so the model can resolve relative dates
    // ("tomorrow", "next Friday", "Nov 29") into the correct ISO 8601 year.
    // The system prompt rule #2 instructs the model to use this anchor.
    const now = new Date();
    lines.push(
      `Current date: ${now.toISOString()} (local: ${now.toLocaleString()})`,
    );
    lines.push(`Current screen: ${snapshot.application.currentScreen}`);
    if (Object.keys(snapshot.application.currentFilters).length > 0) {
      lines.push(`Active filters: ${JSON.stringify(snapshot.application.currentFilters)}`);
    }
    if (snapshot.application.selectedTaskId) {
      lines.push(`Selected task id: ${snapshot.application.selectedTaskId}`);
    }
    if (snapshot.recentToolCalls.length > 0) {
      const recent = snapshot.recentToolCalls
        .slice(-5)
        .map((c) => `${c.toolName}(${JSON.stringify(c.arguments)}) -> ${c.status}`)
        .join('; ');
      lines.push(`Recent tool calls: ${recent}`);
    }
    return lines.join('\n');
  }
}
