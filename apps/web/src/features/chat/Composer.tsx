/** Composer — the bottom AI prompt input with quick-action suggestions. */

import { useState, useRef, useEffect } from 'react';
import { Send, Square, Paperclip, Mic, Sparkles } from 'lucide-react';
import { Button, Textarea } from '@/components/ui';
import { useAgent } from '@/hooks/use-agent';
import { cn } from '@/lib/utils';

const SUGGESTIONS = [
  'Create a task to finish my proposal tomorrow at 3 PM',
  'Delete every completed task',
  'Show only urgent work',
  'Summarize what I should accomplish this week',
];

export function Composer() {
  const [value, setValue] = useState('');
  const { send, stop, status } = useAgent();
  const ref = useRef<HTMLTextAreaElement>(null);
  const busy = status !== 'idle';

  useEffect(() => {
    if (ref.current) {
      ref.current.style.height = 'auto';
      ref.current.style.height = Math.min(ref.current.scrollHeight, 200) + 'px';
    }
  }, [value]);

  const submit = () => {
    if (busy) return;
    send(value);
    setValue('');
  };

  return (
    <div className="border-t bg-background px-4 pb-4 pt-3">
      <div className="mx-auto max-w-3xl">
        {value.trim().length === 0 && !busy && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => setValue(s)}
                className="rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border bg-card p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring">
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Attach" disabled>
            <Paperclip className="h-4 w-4" />
          </Button>
          <Textarea
            ref={ref}
            value={value}
            data-composer
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Message the AI… it can create, complete, delete, and organize your tasks."
            rows={1}
            className={cn('min-h-[40px] flex-1 resize-none border-0 bg-transparent px-1 shadow-none focus-visible:ring-0')}
          />
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Voice" disabled>
            <Mic className="h-4 w-4" />
          </Button>
          {busy ? (
            <Button variant="destructive" size="icon" className="h-8 w-8 shrink-0" onClick={stop} aria-label="Stop">
              <Square className="h-4 w-4" />
            </Button>
          ) : (
            <Button size="icon" className="h-8 w-8 shrink-0" onClick={submit} disabled={!value.trim()} aria-label="Send">
              <Send className="h-4 w-4" />
            </Button>
          )}
        </div>
        <p className="mt-1.5 flex items-center justify-center gap-1 text-center text-[11px] text-muted-foreground">
          <Sparkles className="h-3 w-3" /> The AI operates your tasks autonomously via tools. Press Enter to send.
        </p>
      </div>
    </div>
  );
}
