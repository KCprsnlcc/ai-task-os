/** Global keyboard shortcuts hook. */

import { useEffect } from 'react';
import { useSettingsStore } from '@/store/settings-store';

export function useKeyboardShortcuts() {
  const setCommandPalette = useSettingsStore((s) => s.setCommandPalette);
  const toggleSidebar = useSettingsStore((s) => s.toggleSidebar);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPalette(true);
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      } else if (mod && e.key === '/') {
        e.preventDefault();
        (document.querySelector('[data-composer]') as HTMLElement | null)?.focus();
      } else if (e.key === 'Escape') {
        setCommandPalette(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setCommandPalette, toggleSidebar]);
}
