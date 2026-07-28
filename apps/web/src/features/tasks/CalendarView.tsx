/** CalendarView — month-grid calendar placing tasks by dueDate with navigation. */

import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Skeleton } from '@/components/ui';
import { useAllTasks } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { cn, dueLabel, isOverdue } from '@/lib/utils';
import type { Priority, Task } from '@ai-task-os/shared';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const PRIORITY_DOT: Record<Priority, string> = {
  urgent: 'bg-red-500',
  high: 'bg-orange-500',
  medium: 'bg-blue-500',
  low: 'bg-zinc-400',
};

const MAX_CHIPS = 3;

/** Returns a YYYY-MM-DD key from a Date, ignoring time. */
function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Returns the due-date key for a task (date-only) or null when no dueDate. */
function taskDueKey(task: Task): string | null {
  if (!task.dueDate) return null;
  return dateKey(new Date(task.dueDate));
}

/** Builds the 6x7 grid of Date cells starting from the Sunday of the first week. */
function buildGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push(d);
  }
  return cells;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function CalendarView() {
  const [month, setMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const setInspectedTask = useConversationStore((s) => s.setInspectedTask);
  const { data: tasks, isLoading } = useAllTasks();

  const today = new Date();
  const grid = buildGrid(month);
  const monthLabel = `${MONTH_NAMES[month.getMonth()]} ${month.getFullYear()}`;

  // Index tasks by due-date key for O(1) lookup.
  const byDate = new Map<string, Task[]>();
  let noDueCount = 0;
  for (const t of tasks ?? []) {
    const key = taskDueKey(t);
    if (!key) {
      noDueCount++;
      continue;
    }
    const list = byDate.get(key);
    if (list) list.push(t);
    else byDate.set(key, [t]);
  }

  // Whether any cell in the current month has tasks (for empty-month note).
  let monthTaskCount = 0;
  for (const d of grid) {
    if (d.getMonth() === month.getMonth()) {
      monthTaskCount += byDate.get(dateKey(d))?.length ?? 0;
    }
  }

  function prevMonth() {
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1));
  }
  function nextMonth() {
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1));
  }
  function goToday() {
    const now = new Date();
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
  }

  if (isLoading) {
    return (
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <Skeleton className="h-6 w-32" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-8" />
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-8 w-8" />
          </div>
        </div>
        <div className="grid grid-cols-7 gap-px">
          {Array.from({ length: 42 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col p-4">
      {/* Header: navigation */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-foreground">{monthLabel}</h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={prevMonth} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={goToday}>
            Today
          </Button>
          <Button variant="outline" size="sm" onClick={nextMonth} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {monthTaskCount === 0 && (
        <p className="mb-2 text-sm text-muted-foreground">No tasks this month</p>
      )}

      {/* Day-name header row */}
      <div className="grid grid-cols-7 gap-px border-b border-border pb-1">
        {DAY_NAMES.map((d) => (
          <div key={d} className="px-1 text-center text-xs font-medium text-muted-foreground">
            {d}
          </div>
        ))}
      </div>

      {/* Month grid */}
      <div className="grid flex-1 grid-cols-7 gap-px">
        {grid.map((d, i) => {
          const key = dateKey(d);
          const inMonth = d.getMonth() === month.getMonth();
          const isToday = isSameDay(d, today);
          const dayTasks = byDate.get(key) ?? [];
          const visible = dayTasks.slice(0, MAX_CHIPS);
          const overflow = dayTasks.length - visible.length;

          return (
            <div
              key={i}
              className={cn(
                'min-h-28 border border-border p-1 text-left align-top',
                !inMonth && 'bg-muted/30',
                isToday && 'ring-2 ring-primary ring-inset',
              )}
            >
              <div
                className={cn(
                  'mb-1 text-xs font-medium',
                  inMonth ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {d.getDate()}
              </div>
              <div className="space-y-1">
                {visible.map((t) => {
                  const overdue = t.status === 'active' && isOverdue(t.dueDate);
                  const dimmed = !inMonth;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setInspectedTask(t.id)}
                      className={cn(
                        'flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs transition-colors',
                        'hover:bg-accent',
                        dimmed && 'opacity-50',
                        overdue ? 'text-destructive' : 'text-foreground',
                      )}
                      title={`${t.title}${t.dueDate ? ` · ${dueLabel(t.dueDate)}` : ''}`}
                    >
                      <span
                        className={cn('h-2 w-2 shrink-0 rounded-full', PRIORITY_DOT[t.priority])}
                      />
                      <span className="truncate">{t.title}</span>
                    </button>
                  );
                })}
                {overflow > 0 && (
                  <div
                    className={cn(
                      'px-1 text-[11px] text-muted-foreground',
                      !inMonth && 'opacity-50',
                    )}
                  >
                    +{overflow} more
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {noDueCount > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {noDueCount} task(s) without a due date
        </p>
      )}
    </div>
  );
}
