/** Floating execution indicator — surfaces live agent tool executions. */

import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, CheckCircle2, XCircle, Wrench } from 'lucide-react';
import { useExecutionStore } from '@/store/execution-store';

export function ExecutionIndicator() {
  const running = useExecutionStore((s) => s.running);
  const entries = useExecutionStore((s) => s.entries);

  if (entries.length === 0 && !running) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        className="fixed bottom-24 right-4 z-40 w-72 rounded-lg border bg-popover/95 p-3 shadow-lg backdrop-blur"
      >
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 text-primary" />}
          {running ? 'Agent working…' : 'Execution complete'}
        </div>
        <div className="space-y-1.5">
          {entries.slice(-5).map((e) => (
            <div key={e.id} className="flex items-center gap-2 text-xs">
              <Wrench className="h-3 w-3 text-muted-foreground" />
              <span className="font-mono">{e.toolName}</span>
              <span className="ml-auto flex items-center gap-1">
                {e.status === 'executing' && <Loader2 className="h-3 w-3 animate-spin" />}
                {e.status === 'success' && <CheckCircle2 className="h-3 w-3 text-primary" />}
                {e.status === 'failed' && <XCircle className="h-3 w-3 text-destructive" />}
              </span>
            </div>
          ))}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
