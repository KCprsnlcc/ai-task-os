/** TaskList — renders the filtered/sorted task list with empty + loading states. */

import { AnimatePresence } from 'framer-motion';
import { Inbox } from 'lucide-react';
import { useTasks } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { TaskItem } from './TaskItem';
import { Skeleton } from '@/components/ui';

export function TaskList() {
  const view = useConversationStore((s) => s.view);
  const { data: tasks, isLoading } = useTasks();

  if (isLoading) {
    return (
      <div className="space-y-2 p-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  if (!tasks || tasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <Inbox className="h-6 w-6 text-muted-foreground" />
        </div>
        <div>
          <p className="text-sm font-medium">No tasks here</p>
          <p className="text-xs text-muted-foreground">
            {view === 'today' ? 'Nothing due today. Ask the AI to plan your day.' : 'Ask the AI to create one.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 p-4">
      <AnimatePresence initial={false}>
        {tasks.map((t) => (
          <TaskItem key={t.id} task={t} />
        ))}
      </AnimatePresence>
    </div>
  );
}
