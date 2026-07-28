/** TaskItem — a single row in the task list with checkbox, title, meta, actions. */

import { motion } from 'framer-motion';
import { MoreHorizontal, Archive, Trash2, Copy, RotateCcw, Calendar } from 'lucide-react';
import { Checkbox, Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, Badge } from '@/components/ui';
import { PriorityBadge } from './PriorityBadge';
import { useLifecycle, useDeleteTask, useCategories } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { cn, dueLabel, isOverdue } from '@/lib/utils';
import type { Task } from '@tusk/shared';

export function TaskItem({ task }: { task: Task }) {
  const lifecycle = useLifecycle();
  const del = useDeleteTask();
  const { data: categories = [] } = useCategories();
  const toggleSelected = useConversationStore((s) => s.toggleSelected);
  const selected = useConversationStore((s) => s.selectedTaskIds.includes(task.id));
  const setInspected = useConversationStore((s) => s.setInspectedTask);
  const view = useConversationStore((s) => s.view);

  const completed = task.status === 'completed';
  const overdue = !completed && task.status === 'active' && isOverdue(task.dueDate);
  const category = task.categoryId ? categories.find((c) => c.id === task.categoryId) : undefined;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      className={cn(
        'group flex items-center gap-3 rounded-md border px-3 py-2.5 transition-colors',
        selected ? 'border-primary/40 bg-primary/5' : 'hover:bg-accent/40',
        completed && 'opacity-60',
      )}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={() => toggleSelected(task.id)}
        aria-label="Select task"
      />
      <button
        onClick={(e) => {
          e.stopPropagation();
          lifecycle.mutate({ id: task.id, action: completed ? 'uncomplete' : 'complete' });
        }}
        className={cn(
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
          completed ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40 hover:border-primary',
        )}
        aria-label={completed ? 'Mark incomplete' : 'Mark complete'}
      >
        {completed && <span className="text-[10px]">✓</span>}
      </button>
      <div
        role="button"
        tabIndex={0}
        className="flex flex-1 items-center gap-2 text-left cursor-pointer"
        onClick={() => setInspected(task.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setInspected(task.id);
          }
        }}
      >
        <div className="min-w-0 flex-1">
          <p className={cn('truncate text-sm', completed && 'line-through')}>{task.title}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <PriorityBadge priority={task.priority} />
            {category && (
              <Badge variant="outline" className="gap-1 text-[10px]">
                {category.color && (
                  <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />
                )}
                {category.name}
              </Badge>
            )}
            {task.dueDate && (
              <Badge variant="outline" className={cn('gap-1', overdue && 'border-destructive/40 text-destructive')}>
                <Calendar className="h-3 w-3" />
                {dueLabel(task.dueDate)}
              </Badge>
            )}
            {task.labels.map((l) => (
              <Badge key={l} variant="secondary" className="text-[10px]">{l}</Badge>
            ))}
            {task.estimatedMinutes && (
              <span className="text-[10px] text-muted-foreground">{task.estimatedMinutes}m</span>
            )}
          </div>
        </div>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 opacity-0 group-hover:opacity-100">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setInspected(task.id)}>Open</DropdownMenuItem>
          <DropdownMenuItem onClick={() => lifecycle.mutate({ id: task.id, action: completed ? 'uncomplete' : 'complete' })}>
            {completed ? 'Mark active' : 'Mark complete'}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => lifecycle.mutate({ id: task.id, action: 'duplicate' })}>
            <Copy className="mr-2 h-3.5 w-3.5" /> Duplicate
          </DropdownMenuItem>
          {view === 'archived' ? (
            <DropdownMenuItem onClick={() => lifecycle.mutate({ id: task.id, action: 'restore' })}>
              <RotateCcw className="mr-2 h-3.5 w-3.5" /> Restore
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => lifecycle.mutate({ id: task.id, action: 'archive' })}>
              <Archive className="mr-2 h-3.5 w-3.5" /> Archive
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive" onClick={() => del.mutate(task.id)}>
            <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </motion.div>
  );
}
