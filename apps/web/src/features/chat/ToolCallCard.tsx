/** ToolCallCard — renders a tool execution under an assistant message. */

import { motion } from 'framer-motion';
import { Wrench, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ToolCallData {
  id: string;
  toolName: string;
  status: string;
  message?: string;
}

export function ToolCallCard({ tc }: { tc: ToolCallData }) {
  const Icon =
    tc.status === 'success' ? CheckCircle2 :
    tc.status === 'failed' ? XCircle :
    Loader2;
  const color =
    tc.status === 'success' ? 'text-primary' :
    tc.status === 'failed' ? 'text-destructive' :
    'text-muted-foreground';

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs"
    >
      <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="font-mono">{tc.toolName}</span>
      <span className={cn('ml-auto flex items-center gap-1', color)}>
        <Icon className={cn('h-3.5 w-3.5', tc.status === 'executing' && 'animate-spin')} />
        {tc.status}
      </span>
    </motion.div>
  );
}
