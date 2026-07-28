/**
 * Sidebar — conversation history, pinned/recent, navigation, settings.
 * Collapsible. ChatGPT-inspired minimal aesthetic.
 */

import { useState } from 'react';
import {
  Plus,
  MessageSquare,
  Pin,
  Trash2,
  Settings,
  LayoutDashboard,
  CalendarDays,
  CheckCircle2,
  Archive,
  ListTodo,
  KanbanSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  LogOut,
  Activity,
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useConversations, useCreateConversation, useDeleteConversation, useUpdateConversation } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { useSettingsStore } from '@/store/settings-store';
import { toast } from '@/store/notification-store';
import { cn, formatDate } from '@/lib/utils';
import { Button, Input, ScrollArea } from '@/components/ui';
import { supabase } from '@/lib/supabase-client';
import { NotificationBell } from './NotificationBell';
import type { ViewId } from '@tusk/shared';

const NAV: Array<{ id: ViewId; label: string; icon: typeof ListTodo; path: string }> = [
  { id: 'today', label: 'Today', icon: ListTodo, path: '/tasks/today' },
  { id: 'upcoming', label: 'Upcoming', icon: CalendarDays, path: '/tasks/upcoming' },
  { id: 'all', label: 'All Tasks', icon: LayoutDashboard, path: '/tasks/all' },
  { id: 'completed', label: 'Completed', icon: CheckCircle2, path: '/tasks/completed' },
  { id: 'archived', label: 'Archived', icon: Archive, path: '/tasks/archived' },
  { id: 'kanban' as ViewId, label: 'Kanban', icon: KanbanSquare, path: '/tasks/kanban' },
  { id: 'calendar' as ViewId, label: 'Calendar', icon: CalendarDays, path: '/tasks/calendar' },
  { id: 'activity' as ViewId, label: 'Activity', icon: Activity, path: '/activity' },
  { id: 'observability' as ViewId, label: 'Observability', icon: Activity, path: '/observability' },
];

export function Sidebar() {
  const collapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const toggle = useSettingsStore((s) => s.toggleSidebar);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const { data: conversations } = useConversations();
  const createConv = useCreateConversation();
  const deleteConv = useDeleteConversation();
  const updateConv = useUpdateConversation();
  const navigate = useNavigate();
  const location = useLocation();

  const pinned = (conversations ?? []).filter((c) => c.pinned);
  const recent = (conversations ?? []).filter((c) => !c.pinned).slice(0, 20);

  const newChat = async () => {
    try {
      const conv = await createConv.mutateAsync(undefined);
      setActiveConversation(conv.id);
      navigate(`/chat/${conv.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create conversation');
    }
  };

  if (collapsed) {
    return (
      <aside className="flex w-14 flex-col items-center gap-2 border-r bg-card/50 py-3">
        <Button variant="ghost" size="icon" onClick={toggle} aria-label="Expand sidebar">
          <PanelLeftOpen className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" onClick={newChat} aria-label="New chat" disabled={createConv.isPending}>
          <Plus className="h-4 w-4" />
        </Button>
        {NAV.map((n) => (
          <Button
            key={n.id}
            variant="ghost"
            size="icon"
            onClick={() => navigate(n.path)}
            aria-label={n.label}
            className={cn(location.pathname.startsWith(n.path) && 'bg-accent')}
          >
            <n.icon className="h-4 w-4" />
          </Button>
        ))}
      </aside>
    );
  }

  return (
    <aside className="flex w-64 flex-col border-r bg-card/50">
      <div className="flex items-center justify-between px-3 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold">Tusk</span>
        </div>
        <div className="flex items-center gap-1">
          <NotificationBell />
          <Button variant="ghost" size="icon" onClick={toggle} aria-label="Collapse sidebar" className="h-7 w-7">
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="px-3 pb-2">
        <Button onClick={newChat} className="w-full justify-start gap-2" variant="outline" disabled={createConv.isPending}>
          <Plus className="h-4 w-4" /> New chat
        </Button>
      </div>

      <ScrollArea className="flex-1 px-2">
        <nav className="space-y-0.5 py-2">
          {NAV.map((n) => {
            const active = location.pathname.startsWith(n.path);
            return (
              <button
                key={n.id}
                onClick={() => navigate(n.path)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                  active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </button>
            );
          })}
        </nav>

        {pinned.length > 0 && (
          <Section label="Pinned" icon={Pin}>
            {pinned.map((c) => (
              <ConversationRow
                key={c.id}
                id={c.id}
                title={c.title}
                pinned={c.pinned}
                active={c.id === activeConversationId}
                onClick={() => {
                  setActiveConversation(c.id);
                  navigate(`/chat/${c.id}`);
                }}
                onDelete={() => deleteConv.mutate(c.id)}
                onTogglePin={() => updateConv.mutate({ id: c.id, pinned: !c.pinned })}
                onRename={(title) => updateConv.mutate({ id: c.id, title })}
              />
            ))}
          </Section>
        )}

        <Section label="Recent" icon={MessageSquare}>
          {recent.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">No conversations yet.</p>}
          {recent.map((c) => (
            <ConversationRow
              key={c.id}
              id={c.id}
              title={c.title}
              subtitle={formatDate(c.updatedAt)}
              pinned={c.pinned}
              active={c.id === activeConversationId}
              onClick={() => {
                setActiveConversation(c.id);
                navigate(`/chat/${c.id}`);
              }}
              onDelete={() => deleteConv.mutate(c.id)}
              onTogglePin={() => updateConv.mutate({ id: c.id, pinned: !c.pinned })}
              onRename={(title) => updateConv.mutate({ id: c.id, title })}
            />
          ))}
        </Section>
      </ScrollArea>

      <div className="space-y-1 border-t p-2">
        <Button variant="ghost" className="w-full justify-start gap-2" onClick={() => navigate('/settings')}>
          <Settings className="h-4 w-4" /> Settings
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2 text-muted-foreground" onClick={() => { supabase.auth.signOut(); }}>
          <LogOut className="h-4 w-4" /> Sign out
        </Button>
      </div>
    </aside>
  );
}

function Section({ label, icon: Icon, children }: { label: string; icon: typeof Pin; children: React.ReactNode }) {
  return (
    <div className="py-2">
      <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3 w-3" /> {label}
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function ConversationRow({
  id,
  title,
  subtitle,
  pinned,
  active,
  onClick,
  onDelete,
  onTogglePin,
  onRename,
}: {
  id: string;
  title: string;
  subtitle?: string;
  pinned: boolean;
  active: boolean;
  onClick: () => void;
  onDelete: () => void;
  onTogglePin: () => void;
  onRename: (title: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(title);

  const startEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditValue(title);
    setIsEditing(true);
  };

  const commit = () => {
    const next = editValue.trim();
    if (next && next !== title) onRename(next);
    setIsEditing(false);
  };

  const cancel = () => {
    setEditValue(title);
    setIsEditing(false);
  };

  return (
    <div
      className={cn(
        'group flex cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-sm transition-colors',
        active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
      )}
      onClick={onClick}
    >
      <div className="min-w-0 flex-1">
        {isEditing ? (
          <Input
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              else if (e.key === 'Escape') cancel();
            }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="h-6 px-1.5 py-0 text-xs"
            autoFocus
          />
        ) : (
          <p className="truncate" onDoubleClick={startEdit}>
            {title}
          </p>
        )}
        {subtitle && !isEditing && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="ml-2 flex items-center gap-1">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          className={cn(
            'hidden text-muted-foreground hover:text-foreground group-hover:block',
            pinned && 'block text-primary',
          )}
          aria-label={pinned ? 'Unpin conversation' : 'Pin conversation'}
        >
          <Pin className={cn('h-3.5 w-3.5', pinned && 'fill-current')} />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="hidden text-muted-foreground hover:text-destructive group-hover:block"
          aria-label="Delete conversation"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
