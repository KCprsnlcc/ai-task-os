/** Priority badge with color coding. */

import { Badge } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { Priority } from '@ai-task-os/shared';

const STYLES: Record<Priority, string> = {
  urgent: 'bg-red-500/15 text-red-500 border-red-500/30',
  high: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
  medium: 'bg-blue-500/15 text-blue-500 border-blue-500/30',
  low: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30',
};

export function PriorityBadge({ priority, className }: { priority: Priority; className?: string }) {
  return <Badge variant="outline" className={cn(STYLES[priority], className)}>{priority}</Badge>;
}
