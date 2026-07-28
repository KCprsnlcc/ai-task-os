/** Conversation store — active conversation + UI filters/sort for tasks. */

import { create } from 'zustand';
import type { Conversation, ViewId, SortField, SortDirection, Priority } from '@ai-task-os/shared';
import { useSettingsStore } from './settings-store';

interface ConversationState {
  activeConversationId: string | null;
  setActiveConversation: (id: string | null) => void;

  // Task view UI state (filters/sort/view). Kept here as UI state, separate
  // from server cache (TanStack Query).
  view: ViewId;
  setView: (v: ViewId) => void;
  search: string;
  setSearch: (s: string) => void;
  priorityFilter: Priority | 'all';
  setPriorityFilter: (p: Priority | 'all') => void;
  sortField: SortField;
  sortDirection: SortDirection;
  setSort: (field: SortField, direction: SortDirection) => void;

  selectedTaskIds: string[];
  toggleSelected: (id: string) => void;
  selectMany: (ids: string[]) => void;
  clearSelection: () => void;

  inspectedTaskId: string | null;
  setInspectedTask: (id: string | null) => void;
}

export const useConversationStore = create<ConversationState>((set) => ({
  activeConversationId: null,
  setActiveConversation: (id) => set({ activeConversationId: id }),

  view: 'today',
  setView: (v) => set({ view: v }),
  search: '',
  setSearch: (s) => set({ search: s }),
  priorityFilter: 'all',
  setPriorityFilter: (p) => set({ priorityFilter: p }),
  sortField: 'dueDate',
  sortDirection: 'asc',
  setSort: (field, direction) => set({ sortField: field, sortDirection: direction }),

  selectedTaskIds: [],
  toggleSelected: (id) =>
    set((s) => ({
      selectedTaskIds: s.selectedTaskIds.includes(id)
        ? s.selectedTaskIds.filter((x) => x !== id)
        : [...s.selectedTaskIds, id],
    })),
  selectMany: (ids) => set({ selectedTaskIds: ids }),
  clearSelection: () => set({ selectedTaskIds: [] }),

  inspectedTaskId: null,
  setInspectedTask: (id) => {
    set({ inspectedTaskId: id });
    // Open the context panel when a task is inspected; leave closing to the
    // inspector's own close button (which calls setInspectedTask(null) +
    // setContextPanel(false)).
    if (id) useSettingsStore.getState().setContextPanel(true);
  },
}));

// Re-export Conversation type for convenience.
export type { Conversation };
