/**
 * ActivityView — timeline of user activity logs (task.create, task.update,
 * task.complete, etc.). Color-coded by action verb with expandable metadata.
 */

import { useState } from 'react';
import { Activity, ChevronRight } from 'lucide-react';
import { Card, CardContent, Skeleton } from '@/components/ui';
import { useActivityLogs } from '@/hooks/use-observability';
import type { ActivityLog } from '@ai-task-os/shared';
import { cn } from '@/lib/utils';

/** Relative time label (e.g. "5m ago", "2h ago", "3d ago"). No date library. */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diff = Math.max(0, now - then);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Map an action verb to a tailwind color token. */
function actionColor(action: string): string {
  if (action.includes('create')) return 'text-green-500';
  if (action.includes('update')) return 'text-blue-500';
  if (action.includes('delete')) return 'text-red-500';
  if (action.includes('complete')) return 'text-primary';
  if (action.includes('archive')) return 'text-muted-foreground';
  return 'text-foreground';
}

function ActivityRow({ log }: { log: ActivityLog }) {
  const [open, setOpen] = useState(false);
  const hasMeta = !!log.metadata && Object.keys(log.metadata).length > 0;
  return (
    <div className="flex gap-3 py-2">
      <div className="flex flex-col items-center">
        <div className={cn('flex h-7 w-7 items-center justify-center rounded-full bg-muted', actionColor(log.action))}>
          <Activity className="h-3.5 w-3.5" />
        </div>
        <div className="mt-1 w-px flex-1 bg-border" />
      </div>
      <div className="min-w-0 flex-1 pb-2">
        <div className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-sm font-medium', actionColor(log.action))}>{log.action}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(log.createdAt)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
          {log.entityType && <span>{log.entityType}</span>}
          {log.entityId && <span className="truncate font-mono">#{log.entityId.slice(0, 8)}</span>}
        </div>
        {hasMeta && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} />
            metadata
          </button>
        )}
        {open && hasMeta && (
          <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs">
            {JSON.stringify(log.metadata, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}

export function ActivityView() {
  const { data, isLoading } = useActivityLogs();
  const logs: ActivityLog[] = data ?? [];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="border-b px-4 py-3">
        <h1 className="text-base font-semibold">Activity</h1>
        <p className="text-xs text-muted-foreground">A timeline of everything that happened</p>
      </div>
      <div className="p-4">
        {isLoading ? (
          <Card>
            <CardContent className="space-y-3 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex gap-3">
                  <Skeleton className="h-7 w-7 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Activity className="mb-2 h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No activity yet</p>
          </div>
        ) : (
          <Card>
            <CardContent className="p-4">
              {logs.map((log) => (
                <ActivityRow key={log.id} log={log} />
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
