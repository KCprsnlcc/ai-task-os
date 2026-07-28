/**
 * useAgent — orchestrates a chat turn against the server-side agent SSE stream.
 * Wires streaming events into the agent store and invalidates the task cache
 * when tools mutate state so the UI refreshes optimally.
 */

import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { runAgentStream } from '@/lib/agent-client';
import { useAgentStore } from '@/store/agent-store';
import { useExecutionStore } from '@/store/execution-store';
import { useConversationStore } from '@/store/conversation-store';
import { taskKeys, conversationKeys } from './use-tasks';
import { toast } from '@/store/notification-store';
import { uid } from '@/lib/utils';

export function useAgent() {
  const qc = useQueryClient();
  const agent = useAgentStore();
  const exec = useExecutionStore();
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const setInspectedTask = useConversationStore((s) => s.setInspectedTask);
  const abortRef = useRef<AbortController | null>(null);

  const send = useCallback(
    async (text: string) => {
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
      exec.setRunning(true);

      let mutated = false;
      try {
        const result = await runAgentStream({
          conversationId: activeConversationId,
          message: trimmed,
          signal: controller.signal,
          onEvent: (e) => {
            agent.applyEvent(e);
            if (e.type === 'tool') {
              const entryId = uid('ex');
              exec.add({ id: entryId, correlationId: '', toolName: e.toolName, status: e.status, startedAt: Date.now() });
              exec.update(entryId, { status: e.status, message: e.message });
              if (e.status === 'success' || e.status === 'failed') mutated = true;
            }
          },
        });
        agent.finalizeAssistant(assistantId, result.assistantText || useAgentStore.getState().streamingText);
        // Invalidate message cache so reloaded conversations show fresh history.
        qc.invalidateQueries({ queryKey: conversationKeys.messages(activeConversationId) });
        if (mutated) {
          qc.invalidateQueries({ queryKey: taskKeys.all });
        }
      } catch (err) {
        agent.setStatus('error');
        agent.finalizeAssistant(assistantId, 'Sorry, something went wrong while processing that request.');
        toast.error('Agent error', err instanceof Error ? err.message : undefined);
      } finally {
        exec.setRunning(false);
        agent.setAbort(null);
        abortRef.current = null;
      }
    },
    [activeConversationId, agent, exec, qc, setInspectedTask],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    agent.setStatus('idle');
  }, [agent]);

  return { send, stop, status: agent.status };
}
