/**
 * MessageItem — a single chat message (user or assistant) with tool cards.
 *
 * Resilience features:
 *  - Long messages (> COLLAPSE_THRESHOLD chars) are collapsed behind a
 *    "Show more / Show less" toggle so giant pastes can't blow out the layout.
 *  - The friendly out-of-scope message (sourced from the shared formatter via
 *    chat-constants) renders as a styled muted card with quick-action chips,
 *    turning a refusal into an actionable in-product moment.
 *  - Assistant messages render as GitHub-flavored markdown (code blocks,
 *    lists, tables, headings) with horizontal-scroll containers for wide
 *    content so the sidebar and flex layout never break.
 *  - User messages render as plain pre-wrapped text.
 */

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, User, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ToolExecutionScreen, type ToolCallData } from './ToolExecutionScreen';
import { ChainOfThought } from './ChainOfThought';
import { Markdown } from './Markdown';
import { SUGGESTIONS, OUT_OF_SCOPE_TEXT, COLLAPSE_THRESHOLD } from './chat-constants';

export interface ChatMessageData {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  toolCalls?: ToolCallData[];
  streaming?: boolean;
}

export function MessageItem({
  message,
  streamingText,
}: {
  message: ChatMessageData;
  streamingText?: string;
}) {
  const isUser = message.role === 'user';
  const content = message.streaming ? streamingText || '' : message.content;
  const isOutOfWorkflow = !isUser && content === OUT_OF_SCOPE_TEXT;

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
      {/* min-w-0 + overflow-x-auto on the body wrapper prevents wide content
          (code blocks, long URLs, tables) from pushing the flex layout and
          breaking the sidebar during streaming/generation. */}
      <div className="min-w-0 flex-1 overflow-x-auto">
        <p className="mb-1 text-xs font-medium text-muted-foreground">
          {isUser ? 'You' : 'Assistant'}
        </p>
        {!isUser && message.thinking && (
          <ChainOfThought thinking={message.thinking} isStreaming={message.streaming && !content} />
        )}
        {isOutOfWorkflow ? (
          <OutOfScopeCard />
        ) : (
          <MessageBody content={content} streaming={message.streaming} isUser={isUser} />
        )}
        {message.toolCalls && message.toolCalls.length > 0 && (
          <ToolExecutionScreen toolCalls={message.toolCalls} />
        )}
      </div>
    </motion.div>
  );
}

/** Renders message text with a collapse toggle for long content. */
function MessageBody({
  content,
  streaming,
  isUser,
}: {
  content: string;
  streaming?: boolean;
  isUser: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const isLong = content.length > COLLAPSE_THRESHOLD;
  const showToggle = isLong && !streaming;

  if (showToggle && !expanded) {
    return (
      <div className="text-sm leading-relaxed">
        <div className="max-h-40 overflow-hidden">
          {isUser ? (
            <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{content}</div>
          ) : (
            <Markdown content={content} />
          )}
        </div>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-1 flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          aria-label="Show full message"
        >
          <ChevronDown className="h-3 w-3" /> Show more
        </button>
      </div>
    );
  }

  return (
    <div className="text-sm leading-relaxed">
      {isUser ? (
        <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {content ||
            (streaming ? (
              <span className="inline-block h-4 w-2 animate-blink bg-foreground/70 align-middle" />
            ) : null)}
        </div>
      ) : (
        <>
          {content ? (
            <Markdown content={content} />
          ) : streaming ? (
            <span className="inline-block h-4 w-2 animate-blink bg-foreground/70 align-middle" />
          ) : null}
        </>
      )}
      {showToggle && expanded && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-1 flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          aria-label="Collapse message"
        >
          <ChevronUp className="h-3 w-3" /> Show less
        </button>
      )}
    </div>
  );
}

/** Styled card shown when the assistant explains the request is out of scope. */
function OutOfScopeCard() {
  return (
    <div className="rounded-lg border border-dashed bg-muted/40 p-3">
      <div className="flex items-start gap-2">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-relaxed text-muted-foreground">{OUT_OF_SCOPE_TEXT}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SUGGESTIONS.slice(0, 2).map((s) => (
              <span
                key={s}
                className="rounded-full border bg-background px-2.5 py-1 text-xs text-muted-foreground"
              >
                {s}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
