/**
 * ToolExecutionScreen — a mini "computer use" terminal embedded in the chat
 * that visualises the agent executing tools in real-time.
 *
 * Renders as a small dark terminal window with a title bar, showing each tool
 * call as a command line with a live status indicator. The agent "takes over
 * the interface" — the user watches commands appear and complete as if
 * watching the agent operate a computer.
 */

import { motion, AnimatePresence } from 'framer-motion';
import { Check, X, Loader2, Terminal, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ToolCallData {
  id: string;
  toolName: string;
  status: string;
  message?: string;
}

export function ToolExecutionScreen({ toolCalls }: { toolCalls: ToolCallData[] }) {
  if (toolCalls.length === 0) return null;

  const anyRunning = toolCalls.some((tc) => tc.status === 'executing' || tc.status === 'validated');
  const allDone = toolCalls.every((tc) => tc.status === 'success' || tc.status === 'failed');

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, height: 0 }}
      animate={{ opacity: 1, y: 0, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2 }}
      className="mt-2 overflow-hidden rounded-lg border border-border/60 shadow-sm"
    >
      {/* Title bar — like a mini computer window */}
      <div className="flex items-center gap-2 bg-zinc-900 px-3 py-1.5">
        <div className="flex gap-1.5">
          <div className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
          <div className="h-2.5 w-2.5 rounded-full bg-yellow-500/80" />
          <div className="h-2.5 w-2.5 rounded-full bg-green-500/80" />
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
          <Terminal className="h-3 w-3" />
          {anyRunning ? 'agent — executing' : allDone ? 'agent — complete' : 'agent'}
        </div>
        {anyRunning && (
          <span className="ml-auto flex items-center gap-1 text-[10px] text-zinc-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400" />
            live
          </span>
        )}
      </div>

      {/* Terminal body */}
      <div className="space-y-0.5 bg-zinc-950 p-2.5 font-mono text-[11px] leading-relaxed">
        <AnimatePresence initial={false}>
          {toolCalls.map((tc) => (
            <ToolLine key={tc.id} tc={tc} />
          ))}
        </AnimatePresence>

        {/* Blinking cursor while running */}
        {anyRunning && (
          <div className="flex items-center gap-1 pt-0.5 text-zinc-500">
            <ChevronRight className="h-3 w-3" />
            <span className="inline-block h-3.5 w-1.5 animate-pulse bg-zinc-500" />
          </div>
        )}
      </div>
    </motion.div>
  );
}

/** A single tool execution line in the terminal. */
function ToolLine({ tc }: { tc: ToolCallData }) {
  const isRunning = tc.status === 'executing' || tc.status === 'validated';
  const isSuccess = tc.status === 'success';
  const isFailed = tc.status === 'failed';

  return (
    <motion.div
      initial={{ opacity: 0, x: -4 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.15 }}
      className="flex items-start gap-1.5"
    >
      <ChevronRight className="mt-0.5 h-3 w-3 shrink-0 text-zinc-600" />
      <span
        className={cn(
          'shrink-0 font-medium',
          isRunning && 'text-zinc-300',
          isSuccess && 'text-green-400',
          isFailed && 'text-red-400',
        )}
      >
        {tc.toolName}
      </span>
      {tc.message && (
        <span className="text-zinc-500 break-words [overflow-wrap:anywhere]">— {tc.message}</span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {isRunning && <Loader2 className="h-3 w-3 animate-spin text-zinc-500" />}
        {isSuccess && <Check className="h-3 w-3 text-green-400" />}
        {isFailed && <X className="h-3 w-3 text-red-400" />}
      </span>
    </motion.div>
  );
}
