/** Settings store — UI-level settings (sidebar width, panels, command palette). */

import { create } from 'zustand';

interface SettingsState {
  sidebarCollapsed: boolean;
  contextPanelOpen: boolean;
  commandPaletteOpen: boolean;
  toggleSidebar: () => void;
  setContextPanel: (open: boolean) => void;
  setCommandPalette: (open: boolean) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  sidebarCollapsed: false,
  contextPanelOpen: true,
  commandPaletteOpen: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setContextPanel: (open) => set({ contextPanelOpen: open }),
  setCommandPalette: (open) => set({ commandPaletteOpen: open }),
}));
