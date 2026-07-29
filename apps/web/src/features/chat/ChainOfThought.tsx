/**
 * ChainOfThought — collapsible reasoning panel shown above the assistant's
 * response and tool execution.
 *
 * Renders the agent's chain-of-thought reasoning in a "Thinking..." section
 * that auto-expands while the agent is streaming reasoning, then collapses
 * when the reasoning is complete and the agent starts acting. The user can
 * click to re-expand at any time.
 *
 * Visual style: a subtle indigo-tinted panel with a brain/sparkle icon and
 * an animated shimmer while reasoning is in progress.
 */

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Brain, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export function ChainOfThought({
  thinking,
  isStreaming,
}: {
  thinking: string;
  isStreaming?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);

  // Auto-collapse when reasoning finishes (streaming transitions to false),
  // auto-expand when reasoning starts (streaming transitions to true).
  useEffect(() => {
    setExpanded(!!isStreaming);
  }, [isStreaming]);

  if (!thinking) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="mb-2"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded-md bg-indigo-50/60 px-3 py-1.5 text-left dark:bg-indigo-950/30"
      >
        <Brain
          className={cn(
            'h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400',
            isStreaming && 'animate-pulse',
          )}
        />
        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-300">
          {isStreaming ? 'Thinking…' : 'Thought process'}
        </span>
        <ChevronDown
          className={cn(
            'ml-auto h-3.5 w-3.5 text-indigo-400 transition-transform',
            expanded && 'rotate-180',
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            // While reasoning streams in, snap height to content instantly
            // (duration 0). Animating `height: 'auto'` with `overflow: hidden`
            // while tokens arrive clips the growing text and makes the panel
            // appear to "render only when finished" — the height animation
            // can't keep up with per-token growth. Animate only on the
            // collapse/expand transition (when not streaming).
            transition={{ duration: isStreaming ? 0 : 0.15 }}
            className="overflow-hidden"
          >
            <div className="border-l-2 border-indigo-200 px-3 py-2 dark:border-indigo-800">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {thinking}
                {isStreaming && (
                  <span className="ml-0.5 inline-block h-3 w-1 animate-pulse bg-indigo-400 align-middle" />
                )}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
