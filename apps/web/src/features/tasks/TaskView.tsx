/** TaskView — header + toolbar + list. Used for all task list views. */

import { TaskToolbar } from '@/features/tasks/TaskToolbar';
import { TaskList } from '@/features/tasks/TaskList';
import { useConversationStore } from '@/store/conversation-store';
import { useTasks } from '@/hooks/use-tasks';
import { KanbanSquare, CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui';
import { toast } from '@/store/notification-store';

const TITLES: Record<string, { title: string; subtitle: string }> = {
  today: { title: 'Today', subtitle: 'Tasks due today' },
  upcoming: { title: 'Upcoming', subtitle: 'Everything scheduled ahead' },
  all: { title: 'All Tasks', subtitle: 'Every active task' },
  completed: { title: 'Completed', subtitle: 'Recently completed tasks' },
  archived: { title: 'Archived', subtitle: 'Archived tasks' },
  kanban: { title: 'Kanban', subtitle: 'Board view (coming soon)' },
  calendar: { title: 'Calendar', subtitle: 'Calendar view (coming soon)' },
};

export function TaskView({ view }: { view: string }) {
  const setView = useConversationStore((s) => s.setView);
  setView(view as never);
  const meta = TITLES[view] ?? TITLES.all ?? { title: 'Tasks', subtitle: '' };
  const { data: tasks } = useTasks();
  const count = tasks?.length ?? 0;

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <h1 className="text-base font-semibold">{meta.title}</h1>
          <p className="text-xs text-muted-foreground">{meta.subtitle} · {count} task(s)</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => toast.info('Kanban view', 'A documented extension point — see ARCHITECTURE.md.')}>
            <KanbanSquare className="mr-1.5 h-4 w-4" /> Kanban
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toast.info('Calendar view', 'A documented extension point — see ARCHITECTURE.md.')}>
            <CalendarDays className="mr-1.5 h-4 w-4" /> Calendar
          </Button>
        </div>
      </div>
      <TaskToolbar />
      <div className="flex-1 overflow-y-auto">
        <TaskList />
      </div>
    </div>
  );
}
