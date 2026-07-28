/**
 * Agent store — chat message state for the active conversation, including
 * streaming text, in-flight tool calls, and run status. This is UI/agent
 * state only; server cache lives in TanStack Query.
 */

import { create } from 'zustand';
import type { StreamingEvent } from '@tusk/shared';
import { uid } from '@/lib/utils';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Chain-of-thought reasoning text shown in a collapsible "Thinking" section. */
  thinking?: string;
  /** Tool-call cards rendered under an assistant message. */
  toolCalls?: Array<{ id: string; toolName: string; status: string; message?: string }>;
  streaming?: boolean;
}

export type AgentStatus = 'idle' | 'thinking' | 'executing' | 'streaming' | 'error';

interface AgentState {
  messages: ChatMessage[];
  status: AgentStatus;
  streamingText: string;
  abort: AbortController | null;

  // lifecycle
  reset: () => void;
  loadMessages: (msgs: ChatMessage[]) => void;
  pushUser: (content: string) => void;
  beginAssistant: () => string; // returns assistant message id
  appendDelta: (delta: string) => void;
  appendThinking: (delta: string) => void;
  setStreamingText: (text: string) => void;
  addToolCall: (assistantId: string, tc: { id: string; toolName: string; status: string; message?: string }) => void;
  updateToolCall: (assistantId: string, tcId: string, patch: Partial<{ status: string; message: string }>) => void;
  finalizeAssistant: (id: string, content: string) => void;
  setStatus: (s: AgentStatus) => void;
  setAbort: (a: AbortController | null) => void;
  applyEvent: (e: StreamingEvent) => void;
}

export const useAgentStore = create<AgentState>((set, get) => ({
  messages: [],
  status: 'idle',
  streamingText: '',
  abort: null,

  reset: () => set({ messages: [], status: 'idle', streamingText: '' }),
  loadMessages: (msgs) => set({ messages: msgs }),
  pushUser: (content) => set((s) => ({ messages: [...s.messages, { id: uid('m'), role: 'user', content }] })),

  beginAssistant: () => {
    const id = uid('a');
    set((s) => ({ messages: [...s.messages, { id, role: 'assistant', content: '', streaming: true, toolCalls: [] }], status: 'streaming', streamingText: '' }));
    return id;
  },

  appendDelta: (delta) => set((s) => ({ streamingText: s.streamingText + delta })),

  appendThinking: (delta) =>
    set((s) => {
      const last = s.messages.at(-1);
      if (!last || last.role !== 'assistant') return s;
      const existing = last.thinking ?? '';
      return {
        messages: s.messages.map((m) =>
          m.id === last.id ? { ...m, thinking: existing + delta } : m,
        ),
      };
    }),

  setStreamingText: (text) => set({ streamingText: text }),

  addToolCall: (assistantId, tc) =>
    set((s) => ({
      messages: s.messages.map((m) =>
        m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls ?? []), tc] } : m,
      ),
    })),

  updateToolCall: (assistantId, tcId, patch) =>
    set((s) => ({
      messages: s.messages.map((m) =>
        m.id === assistantId
          ? {
              ...m,
              toolCalls: (m.toolCalls ?? []).map((tc) => (tc.id === tcId ? { ...tc, ...patch } : tc)),
            }
          : m,
      ),
    })),

  finalizeAssistant: (id, content) =>
    set((s) => ({
      messages: s.messages.map((m) => (m.id === id ? { ...m, content, streaming: false } : m)),
      status: 'idle',
      streamingText: '',
    })),

  setStatus: (status) => set({ status }),
  setAbort: (a) => set({ abort: a }),

  applyEvent: (e) => {
    const state = get();
    switch (e.type) {
      case 'text':
        state.appendDelta(e.delta);
        break;
      case 'thinking':
        state.appendThinking(e.delta);
        break;
      case 'paused':
        state.setStatus('executing');
        break;
      case 'tool': {
        const last = state.messages.at(-1);
        if (last && last.role === 'assistant') {
          // Update the most recent non-terminal card with the same tool name,
          // or create a new card if none exists. This prevents duplicate cards
          // from the validated → executing → success event sequence.
          const terminal = new Set(['success', 'failed']);
          const existing = [...(last.toolCalls ?? [])]
            .reverse()
            .find((tc) => tc.toolName === e.toolName && !terminal.has(tc.status));
          if (existing) {
            state.updateToolCall(last.id, existing.id, { status: e.status, message: e.message });
          } else {
            state.addToolCall(last.id, { id: uid('tc'), toolName: e.toolName, status: e.status, message: e.message });
          }
        }
        break;
      }
      case 'resumed':
        state.setStatus('streaming');
        break;
      case 'error':
        state.setStatus('error');
        break;
      case 'done':
        // Final content handled by finalizeAssistant via the runner.
        break;
    }
  },
}));
