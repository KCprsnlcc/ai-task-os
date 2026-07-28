/**
 * App shell — composes the sidebar, main workspace, context panel, and global
 * overlays (command palette, execution indicator, toaster). Routes render into
 * the main workspace area.
 */

import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import { Sidebar } from '@/components/layout/Sidebar';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { ExecutionIndicator } from '@/components/layout/ExecutionIndicator';
import { Toaster } from '@/components/layout/Toaster';
import { TaskInspector } from '@/features/tasks/TaskInspector';
import { TaskView } from '@/features/tasks/TaskView';
import { ChatPanel } from '@/features/chat/ChatPanel';
import { AnalyticsView } from '@/features/analytics/AnalyticsView';
import { SettingsView } from '@/features/settings/SettingsView';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard';
import { useConversationStore } from '@/store/conversation-store';
import { useEffect } from 'react';

function ChatRoute() {
  const { conversationId } = useParams();
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  useEffect(() => {
    setActiveConversation(conversationId ?? null);
  }, [conversationId, setActiveConversation]);
  return <ChatPanel />;
}

export default function App() {
  useKeyboardShortcuts();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="flex min-w-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Routes>
            <Route path="/" element={<Navigate to="/tasks/today" replace />} />
            <Route path="/tasks/:view" element={<TaskRoute />} />
            <Route path="/chat" element={<ChatPanel />} />
            <Route path="/chat/:conversationId" element={<ChatRoute />} />
            <Route path="/analytics" element={<AnalyticsView />} />
            <Route path="/settings" element={<SettingsView />} />
            <Route path="*" element={<Navigate to="/tasks/today" replace />} />
          </Routes>
        </div>
        <TaskInspector />
      </main>
      <CommandPalette />
      <ExecutionIndicator />
      <Toaster />
    </div>
  );
}

function TaskRoute() {
  const { view } = useParams();
  return <TaskView view={view ?? 'today'} />;
}
