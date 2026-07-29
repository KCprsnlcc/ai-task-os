/**
 * useAgent — orchestrates a chat turn against the server-side agent SSE stream.
 * Wires streaming events into the agent store and invalidates the task cache
 * when tools mutate state so the UI refreshes optimally.
 */

import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { runAgentStream } from '@/lib/agent-client';
import { useAgentStore } from '@/store/agent-store';
import { useConversationStore } from '@/store/conversation-store';
import { taskKeys, conversationKeys } from './use-tasks';
import { toast } from '@/store/notification-store';

/** Safety timeout — if the stream hasn't completed in 120s, abort it. */
const STREAM_TIMEOUT_MS = 120_000;

export function useAgent() {
  const qc = useQueryClient();
  const agent = useAgentStore();
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const abortRef = useRef<AbortController | null>(null);

  const send = useCallback(
    async (text: string, model?: string) => {
      if (!activeConversationId) {
        toast.error('No active conversation', 'Create or select a conversation first.');
        return;
      }
      const trimmed = text.trim();
      if (!trimmed) return;

      agent.pushUser(trimmed);
      const assistantId = agent.beginAssistant();
      const controller = new AbortController();
      abortRef.current = controller;
      agent.setAbort(controller);

      // Safety timeout — abort the stream if it runs too long (prevents
      // the UI from appearing stuck in an infinite agent loop).
      const timeout = setTimeout(() => {
        if (!controller.signal.aborted) {
          controller.abort();
          toast.error('Agent timed out', 'The agent took too long and was stopped.');
        }
      }, STREAM_TIMEOUT_MS);

      let mutated = false;
      try {
        const result = await runAgentStream({
          conversationId: activeConversationId,
          message: trimmed,
          model,
          signal: controller.signal,
          onEvent: (e) => {
            agent.applyEvent(e);
            if (e.type === 'tool' && (e.status === 'success' || e.status === 'failed')) {
              mutated = true;
            }
          },
        });
        agent.finalizeAssistant(assistantId, result.assistantText || useAgentStore.getState().streamingText);
        // Invalidate message cache so reloaded conversations show fresh history.
        qc.invalidateQueries({ queryKey: conversationKeys.messages(activeConversationId) });
        // Invalidate tool call cache so reloaded conversations show tool cards.
        qc.invalidateQueries({ queryKey: conversationKeys.toolCalls(activeConversationId) });
        if (mutated) {
          qc.invalidateQueries({ queryKey: taskKeys.all });
        }
      } catch (err) {
        agent.setStatus('error');
        agent.finalizeAssistant(assistantId, 'Sorry, something went wrong while processing that request.');
        if (!(controller.signal.aborted)) {
          toast.error('Agent error', err instanceof Error ? err.message : undefined);
        }
      } finally {
        clearTimeout(timeout);
        agent.setAbort(null);
        abortRef.current = null;
      }
    },
    [activeConversationId, agent, qc],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    agent.setStatus('idle');
  }, [agent]);

  return { send, stop, status: agent.status };
}
