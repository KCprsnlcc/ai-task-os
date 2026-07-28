/**
 * Command palette (cmdk) — keyboard-first navigation + quick actions.
 * Open with Cmd/Ctrl+K.
 */

import { Command } from 'cmdk';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Plus,
  ListTodo,
  CalendarDays,
  CheckCircle2,
  Archive,
  LayoutDashboard,
  BarChart3,
  Settings,
  Moon,
  Sun,
  KanbanSquare,
} from 'lucide-react';
import { useSettingsStore } from '@/store/settings-store';
import { useThemeStore } from '@/store/theme-store';
import { useCreateConversation } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { cn } from '@/lib/utils';

export function CommandPalette() {
  const open = useSettingsStore((s) => s.commandPaletteOpen);
  const setOpen = useSettingsStore((s) => s.setCommandPalette);
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const createConv = useCreateConversation();
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);

  const go = (path: string) => {
    navigate(path);
    setOpen(false);
  };

  const newChat = async () => {
    const conv = await createConv.mutateAsync(undefined);
    setActiveConversation(conv.id);
    go(`/chat/${conv.id}`);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 backdrop-blur-sm pt-[15vh] animate-fade-in" onClick={() => setOpen(false)}>
      <Command
        loop
        className="w-full max-w-xl rounded-xl border bg-popover shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <Command.Input placeholder="Search commands…" className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" autoFocus />
        </div>
        <Command.List className="max-h-[50vh] overflow-auto p-2">
          <Command.Empty className="py-6 text-center text-sm text-muted-foreground">No results.</Command.Empty>

          <Command.Group heading="Actions" className={cn(groupClass)}>
            <Row icon={Plus} label="New chat" onSelect={newChat} />
            <Row icon={theme === 'dark' ? Sun : Moon} label="Toggle theme" onSelect={() => { toggleTheme(); setOpen(false); }} />
          </Command.Group>

          <Command.Group heading="Navigate" className={cn(groupClass)}>
            <Row icon={ListTodo} label="Today" onSelect={() => go('/tasks/today')} />
            <Row icon={CalendarDays} label="Upcoming" onSelect={() => go('/tasks/upcoming')} />
            <Row icon={LayoutDashboard} label="All Tasks" onSelect={() => go('/tasks/all')} />
            <Row icon={CheckCircle2} label="Completed" onSelect={() => go('/tasks/completed')} />
            <Row icon={Archive} label="Archived" onSelect={() => go('/tasks/archived')} />
            <Row icon={KanbanSquare} label="Kanban" onSelect={() => go('/tasks/kanban')} />
            <Row icon={CalendarDays} label="Calendar" onSelect={() => go('/tasks/calendar')} />
            <Row icon={BarChart3} label="Analytics" onSelect={() => go('/analytics')} />
            <Row icon={Settings} label="Settings" onSelect={() => go('/settings')} />
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}

const groupClass = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted-foreground';

function Row({ icon: Icon, label, onSelect }: { icon: typeof Search; label: string; onSelect: () => void }) {
  return (
    <Command.Item onSelect={onSelect} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground">
      <Icon className="h-4 w-4 text-muted-foreground" />
      {label}
    </Command.Item>
  );
}
