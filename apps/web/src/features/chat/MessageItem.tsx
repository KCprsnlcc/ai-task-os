/** MessageItem — a single chat message (user or assistant) with tool cards. */

import { motion } from 'framer-motion';
import { Sparkles, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ToolCallCard, type ToolCallData } from './ToolCallCard';

export interface ChatMessageData {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCallData[];
  streaming?: boolean;
}

export function MessageItem({ message, streamingText }: { message: ChatMessageData; streamingText?: string }) {
  const isUser = message.role === 'user';
  const content = message.streaming ? (streamingText || '') : message.content;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn('flex gap-3 px-4 py-4', isUser ? 'bg-background' : 'bg-muted/30')}
    >
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
          isUser ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground',
        )}
      >
        {isUser ? <User className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-xs font-medium text-muted-foreground">{isUser ? 'You' : 'Assistant'}</p>
        <div className="text-sm leading-relaxed">
          {content || (message.streaming ? <span className="inline-block h-4 w-2 animate-blink bg-foreground/70 align-middle" /> : null)}
        </div>
        {message.toolCalls && message.toolCalls.length > 0 && (
          <div className="mt-2 space-y-1.5">
            {message.toolCalls.map((tc) => (
              <ToolCallCard key={tc.id} tc={tc} />
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
