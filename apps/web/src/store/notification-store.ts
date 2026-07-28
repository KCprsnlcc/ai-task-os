/** Notification store — ephemeral toasts. */

import { create } from 'zustand';
import { uid } from '@/lib/utils';

export interface Toast {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body?: string;
}

interface NotificationState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: string) => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
  toasts: [],
  push: (t) => {
    const id = uid('toast');
    set((s) => ({ toasts: [...s.toasts, { ...t, id }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

export const toast = {
  info: (title: string, body?: string) => useNotificationStore.getState().push({ kind: 'info', title, body }),
  success: (title: string, body?: string) => useNotificationStore.getState().push({ kind: 'success', title, body }),
  warning: (title: string, body?: string) => useNotificationStore.getState().push({ kind: 'warning', title, body }),
  error: (title: string, body?: string) => useNotificationStore.getState().push({ kind: 'error', title, body }),
};
