/** Execution store — floating execution indicator state (observability surface). */

import { create } from 'zustand';

export interface ExecutionEntry {
  id: string;
  correlationId: string;
  toolName: string;
  status: 'validated' | 'executing' | 'success' | 'failed';
  startedAt: number;
  message?: string;
}

interface ExecutionState {
  entries: ExecutionEntry[];
  running: boolean;
  add: (e: ExecutionEntry) => void;
  update: (id: string, patch: Partial<ExecutionEntry>) => void;
  setRunning: (r: boolean) => void;
  clear: () => void;
}

export const useExecutionStore = create<ExecutionState>((set) => ({
  entries: [],
  running: false,
  add: (e) => set((s) => ({ entries: [...s.entries.slice(-9), e] })),
  update: (id, patch) =>
    set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
  setRunning: (r) => set({ running: r }),
  clear: () => set({ entries: [] }),
}));
