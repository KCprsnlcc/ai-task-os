/** KanbanView — three-column board (Active / Completed / Archived) with native HTML5 drag-and-drop that drives task lifecycle mutations. */

import { Badge, Skeleton } from '@/components/ui';
import { useAllTasks, useLifecycle } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { PriorityBadge } from './PriorityBadge';
import { cn, dueLabel, isOverdue } from '@/lib/utils';
import type { Task, TaskStatus } from '@ai-task-os/shared';

type ColumnKey = 'active' | 'completed' | 'archived';

interface ColumnDef {
  key: ColumnKey;
  title: string;
  headerClass: string;
}

const COLUMNS: ColumnDef[] = [
  { key: 'active', title: 'Active', headerClass: 'text-foreground' },
  { key: 'completed', title: 'Completed', headerClass: 'text-primary' },
  { key: 'archived', title: 'Archived', headerClass: 'text-muted-foreground' },
];

/** Resolve the lifecycle action for moving a task from `from` status into the `to` column. */
function actionForMove(from: TaskStatus, to: ColumnKey): 'complete' | 'uncomplete' | 'archive' | 'restore' | null {
  if (from === to) return null;
  switch (to) {
    case 'active':
      return from === 'completed' ? 'uncomplete' : 'restore';
    case 'completed':
      return 'complete';
    case 'archived':
      return 'archive';
  }
}

export function KanbanView() {
  const { data, isLoading } = useAllTasks();
  const lifecycle = useLifecycle();
  const setInspectedTask = useConversationStore((s) => s.setInspectedTask);

  const tasks = data ?? [];
  const grouped: Record<ColumnKey, Task[]> = {
    active: tasks.filter((t) => t.status === 'active'),
    completed: tasks.filter((t) => t.status === 'completed'),
    archived: tasks.filter((t) => t.status === 'archived'),
  };

  const handleDrop = (to: ColumnKey, taskId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const action = actionForMove(task.status, to);
    if (action) lifecycle.mutate({ id: taskId, action });
  };

  return (
    <div className="flex h-full gap-4 overflow-x-auto p-4">
      {COLUMNS.map((col) => (
        <KanbanColumn
          key={col.key}
          column={col}
          tasks={grouped[col.key]}
          isLoading={isLoading}
          onInspect={setInspectedTask}
          onDrop={handleDrop}
        />
      ))}
    </div>
  );
}

interface KanbanColumnProps {
  column: ColumnDef;
  tasks: Task[];
  isLoading: boolean;
  onInspect: (id: string) => void;
  onDrop: (to: ColumnKey, taskId: string) => void;
}

function KanbanColumn({ column, tasks, isLoading, onInspect, onDrop }: KanbanColumnProps) {
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('text/plain');
    if (taskId) onDrop(column.key, taskId);
  };

  return (
    <div
      className="flex h-full w-72 shrink-0 flex-col rounded-lg border bg-card"
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h3 className={cn('text-sm font-semibold', column.headerClass)}>{column.title}</h3>
        <Badge variant="secondary" className="text-[10px]">{tasks.length}</Badge>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        {isLoading
          ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20 w-full rounded-md" />)
          : tasks.length === 0
            ? <p className="px-1 py-4 text-center text-xs text-muted-foreground">No tasks</p>
            : tasks.map((task) => (
              <KanbanCard key={task.id} task={task} onInspect={onInspect} />
            ))}
      </div>
    </div>
  );
}

interface KanbanCardProps {
  task: Task;
  onInspect: (id: string) => void;
}

function KanbanCard({ task, onInspect }: KanbanCardProps) {
  const overdue = task.status === 'active' && isOverdue(task.dueDate);

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.dataTransfer.setData('text/plain', task.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      onClick={() => onInspect(task.id)}
      className={cn(
        'cursor-grab rounded-md border bg-background p-3 transition-colors hover:border-primary/40 hover:bg-accent/40 active:cursor-grabbing',
        task.status === 'completed' && 'opacity-60',
      )}
    >
      <p className="truncate text-sm font-medium">{task.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PriorityBadge priority={task.priority} />
        {task.dueDate && (
          <Badge variant="outline" className={cn(overdue && 'border-destructive/40 text-destructive')}>
            {dueLabel(task.dueDate)}
          </Badge>
        )}
        {task.labels.map((label) => (
          <Badge key={label} variant="secondary" className="text-[10px]">{label}</Badge>
        ))}
      </div>
    </div>
  );
}
