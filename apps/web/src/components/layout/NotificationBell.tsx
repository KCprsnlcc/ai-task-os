/**
 * NotificationBell — bell icon button with an unread badge that opens a
 * dropdown panel listing notifications. Supports mark-as-read, delete, and
 * "mark all read". Uses the shadcn DropdownMenu primitive.
 */

import { Bell, Info, CheckCircle2, AlertTriangle, XCircle, Trash2 } from 'lucide-react';
import type { Notification } from '@ai-task-os/shared';
import { Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from '@/components/ui';
import { useNotifications, useMarkNotificationRead, useDeleteNotification } from '@/hooks/use-tasks';
import { cn } from '@/lib/utils';

const KIND_ICON: Record<Notification['kind'], typeof Info> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

const KIND_COLOR: Record<Notification['kind'], string> = {
  info: 'text-blue-500',
  success: 'text-green-500',
  warning: 'text-yellow-500',
  error: 'text-destructive',
};

/** Relative time label, e.g. "5m ago", "2h ago", "3d ago". */
function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const sec = Math.round(diff / 1000);
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationBell() {
  const { data } = useNotifications();
  // `data` is untyped until the backend HTTP client methods land; coerce to the
  // shared Notification type so this component stays type-safe in the meantime.
  const notifications: Notification[] = (data as Notification[] | undefined) ?? [];
  const markRead = useMarkNotificationRead();
  const del = useDeleteNotification();

  const unread = notifications.filter((n) => !n.read);
  const unreadCount = unread.length;

  const markAllRead = () => {
    for (const n of unread) markRead.mutate({ id: n.id, read: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-7 w-7" aria-label="Notifications">
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-destructive-foreground">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">Notifications</span>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Mark all read
            </button>
          )}
        </div>

        {notifications.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications</div>
        ) : (
          <div className="max-h-80 overflow-auto">
            {notifications.map((n) => {
              const Icon = KIND_ICON[n.kind];
              return (
                <div
                  key={n.id}
                  className={cn(
                    'group flex gap-2 border-b px-3 py-2 last:border-b-0',
                    !n.read && 'bg-accent/40',
                  )}
                >
                  <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', KIND_COLOR[n.kind])} />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      if (!n.read) markRead.mutate({ id: n.id, read: true });
                    }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{n.title}</span>
                      {!n.read && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-label="Unread" />
                      )}
                    </div>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</p>}
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{relativeTime(n.createdAt)}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => del.mutate(n.id)}
                    className="hidden text-muted-foreground hover:text-destructive group-hover:block"
                    aria-label="Delete notification"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
