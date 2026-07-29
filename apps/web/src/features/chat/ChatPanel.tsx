/**
 * ChatPanel — the main chat workspace. Renders the message list with streaming
 * typing animation and the composer. Loads persisted messages when a
 * conversation is selected.
 */

import { useEffect, useRef, useState } from 'react';
import { Sparkles, Pin } from 'lucide-react';
import { useAgentStore, type ChatMessage } from '@/store/agent-store';
import { useMessages, useConversations, useUpdateConversation, useToolCalls } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { MessageItem } from './MessageItem';
import { Composer } from './Composer';
import { Button, Input } from '@/components/ui';
import { useNavigate } from 'react-router-dom';
import { useCreateConversation } from '@/hooks/use-tasks';
import { cn } from '@/lib/utils';

export function ChatPanel() {
  const messages = useAgentStore((s) => s.messages);
  const streamingText = useAgentStore((s) => s.streamingText);
  const loadMessages = useAgentStore((s) => s.loadMessages);
  const reset = useAgentStore((s) => s.reset);
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const { data: persisted } = useMessages(activeConversationId);
  const { data: persistedToolCalls } = useToolCalls(activeConversationId);
  const { data: conversations } = useConversations();
  const updateConv = useUpdateConversation();
  const createConv = useCreateConversation();
  const navigate = useNavigate();
  const bottomRef = useRef<HTMLDivElement>(null);
  // Track which conversation was last loaded from the DB so we only reload
  // when the user switches conversations — NOT when a query refetch fires
  // after an agent run (which would wipe the streamed text).
  const loadedConvRef = useRef<string | null>(null);

  const activeConversation = (conversations ?? []).find((c) => c.id === activeConversationId);

  // When the active conversation changes (not on refetch), load its persisted
  // messages + tool calls from the DB. Tool calls are attached to the
  // assistant message that precedes them so tool cards render on reload.
  useEffect(() => {
    if (!activeConversationId || !persisted) return;
    // Only reload when switching conversations, not on query refetch.
    if (loadedConvRef.current === activeConversationId) return;
    loadedConvRef.current = activeConversationId;
    reset();
    const toolCalls = persistedToolCalls ?? [];
    const remaining = [...toolCalls];
    const messages = persisted
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => {
        if (m.role !== 'assistant') {
          return { id: m.id, role: 'user' as const, content: m.content, toolCalls: [] as ChatMessage['toolCalls'] };
        }
        const matched: ChatMessage['toolCalls'] = [];
        if (m.toolCalls.length > 0) {
          for (const tcId of m.toolCalls) {
            const idx = remaining.findIndex((tc) => tc.id === tcId);
            if (idx >= 0) {
              const tc = remaining.splice(idx, 1)[0]!;
              matched.push({
                id: tc.id,
                toolName: tc.toolName,
                status: tc.status,
                message: tc.error ?? (typeof tc.result === 'string' ? tc.result : undefined),
              });
            }
          }
        }
        return { id: m.id, role: 'assistant' as const, content: m.content, toolCalls: matched };
      });
    loadMessages(messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, persisted, persistedToolCalls]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  if (!activeConversationId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Sparkles className="h-7 w-7" />
        </div>
        <div>
          <h1 className="text-xl font-semibold">Tusk</h1>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Your AI operates your tasks autonomously. Start a conversation to create, organize, and manage your work.
          </p>
        </div>
        <Button
          onClick={async () => {
            const conv = await createConv.mutateAsync(undefined);
            setActiveConversation(conv.id);
            navigate(`/chat/${conv.id}`);
          }}
        >
          Start a new chat
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <ConversationHeader
        title={activeConversation?.title ?? 'Conversation'}
        pinned={activeConversation?.pinned ?? false}
        onTogglePin={() => activeConversationId && updateConv.mutate({ id: activeConversationId, pinned: !activeConversation?.pinned })}
        onRename={(title) => activeConversationId && updateConv.mutate({ id: activeConversationId, title })}
      />
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto max-w-3xl pb-4">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-24 text-center">
              <h2 className="text-lg font-semibold">How can I help today?</h2>
              <p className="max-w-sm text-sm text-muted-foreground">
                Try: "Create a task to finish my proposal tomorrow at 3 PM" or "Delete every completed task".
              </p>
            </div>
          ) : (
            messages.map((m) => <MessageItem key={m.id} message={m} streamingText={streamingText} />)
          )}
          <div ref={bottomRef} />
        </div>
      </div>
      <Composer />
    </div>
  );
}

function ConversationHeader({
  title,
  pinned,
  onTogglePin,
  onRename,
}: {
  title: string;
  pinned: boolean;
  onTogglePin: () => void;
  onRename: (title: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(title);

  const startEdit = () => {
    setEditValue(title);
    setIsEditing(true);
  };

  const commit = () => {
    const next = editValue.trim();
    if (next && next !== title) onRename(next);
    setIsEditing(false);
  };

  const cancel = () => {
    setEditValue(title);
    setIsEditing(false);
  };

  return (
    <div className="flex items-center gap-2 border-b px-4 py-2">
      <div className="min-w-0 flex-1">
        {isEditing ? (
          <Input
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              else if (e.key === 'Escape') cancel();
            }}
            className="h-7 text-sm"
            autoFocus
          />
        ) : (
          <h2
            className="cursor-pointer truncate text-sm font-medium"
            onDoubleClick={startEdit}
            title="Double-click to rename"
          >
            {title}
          </h2>
        )}
      </div>
      <button
        onClick={onTogglePin}
        className={cn(
          'text-muted-foreground transition-colors hover:text-foreground',
          pinned && 'text-primary',
        )}
        aria-label={pinned ? 'Unpin conversation' : 'Pin conversation'}
      >
        <Pin className={cn('h-4 w-4', pinned && 'fill-current')} />
      </button>
    </div>
  );
}
