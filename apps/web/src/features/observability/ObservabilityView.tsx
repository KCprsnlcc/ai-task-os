/**
 * ObservabilityView — execution observability dashboard. Summary stats over
 * recent LLM executions plus tabbed tables for execution logs and tool calls.
 */

import { Zap, Clock, DollarSign, Activity } from 'lucide-react';
import { Card, CardContent, Tabs, TabsList, TabsTrigger, TabsContent, Badge, Skeleton } from '@/components/ui';
import { useExecutionLogs, useToolCalls } from '@/hooks/use-observability';
import type { ExecutionLog, ToolCall, ToolCallStatus } from '@ai-task-os/shared';
import { cn } from '@/lib/utils';

/** Relative time label (e.g. "5m ago", "2h ago", "3d ago"). No date library. */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diff = Math.max(0, now - then);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatCost(usd: number): string {
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

/** Tailwind badge classes per tool-call status. */
const statusBadge: Record<ToolCallStatus, string> = {
  success: 'border-transparent bg-green-500/15 text-green-500',
  failed: 'border-transparent bg-red-500/15 text-red-500',
  executing: 'border-transparent bg-blue-500/15 text-blue-500',
  pending: 'border-transparent bg-muted text-muted-foreground',
  validated: 'border-transparent bg-blue-500/15 text-blue-500',
  rolled_back: 'border-transparent bg-orange-500/15 text-orange-500',
};

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: typeof Zap;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg bg-muted', color)}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-2xl font-semibold">{value}</p>
          <p className="text-xs text-muted-foreground">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function ExecutionRow({ log }: { log: ExecutionLog }) {
  return (
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3 border-b py-2 text-sm last:border-0">
      <div className="flex flex-col">
        <span className="text-xs text-muted-foreground">{relativeTime(log.timestamp)}</span>
        <span className="font-mono text-xs text-muted-foreground">{log.model}</span>
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {log.selectedTool ? (
            <Badge variant="secondary" className="font-mono">{log.selectedTool}</Badge>
          ) : (
            <span className="text-xs text-muted-foreground">no tool</span>
          )}
          {log.error && <Badge variant="destructive">error</Badge>}
          {log.retryCount > 0 && <span className="text-xs text-muted-foreground">↻{log.retryCount}</span>}
        </div>
        {log.error && <p className="mt-0.5 truncate text-xs text-destructive">{log.error}</p>}
      </div>
      <div className="flex flex-col items-end text-xs text-muted-foreground">
        <span>{formatMs(log.latencyMs)}</span>
        <span>
          {log.totalTokenCount ?? (log.promptTokenCount ?? 0) + (log.completionTokenCount ?? 0)} tok
          {log.estimatedCostUsd != null && ` · ${formatCost(log.estimatedCostUsd)}`}
        </span>
      </div>
    </div>
  );
}

function ToolCallRow({ call }: { call: ToolCall }) {
  return (
    <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b py-2 text-sm last:border-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate font-mono text-xs font-medium">{call.toolName}</span>
          <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', statusBadge[call.status])}>
            {call.status}
          </span>
        </div>
        <p className="truncate text-xs text-muted-foreground">{call.correlationId}</p>
        {call.error && <p className="mt-0.5 truncate text-xs text-destructive">{call.error}</p>}
      </div>
      <span className="text-xs text-muted-foreground">{call.durationMs != null ? formatMs(call.durationMs) : '—'}</span>
      <span className="text-xs text-muted-foreground">{relativeTime(call.startedAt)}</span>
    </div>
  );
}

export function ObservabilityView() {
  const { data: execLogs, isLoading: execLoading } = useExecutionLogs();
  const { data: toolCalls, isLoading: toolsLoading } = useToolCalls();
  const logs: ExecutionLog[] = execLogs ?? [];
  const calls: ToolCall[] = toolCalls ?? [];

  const totalTokens = logs.reduce((sum: number, l: ExecutionLog) => sum + (l.totalTokenCount ?? 0), 0);
  const totalCost = logs.reduce((sum: number, l: ExecutionLog) => sum + (l.estimatedCostUsd ?? 0), 0);
  const avgLatency = logs.length > 0 ? logs.reduce((sum: number, l: ExecutionLog) => sum + l.latencyMs, 0) / logs.length : 0;

  const loading = execLoading || toolsLoading;

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="border-b px-4 py-3">
        <h1 className="text-base font-semibold">Observability</h1>
        <p className="text-xs text-muted-foreground">LLM executions and tool calls at a glance</p>
      </div>
      <div className="p-4">
        {loading ? (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        ) : logs.length === 0 && calls.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Activity className="mb-2 h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No execution data yet</p>
          </div>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard icon={Zap} label="Total Executions" value={String(logs.length)} color="text-primary" />
              <StatCard icon={Activity} label="Total Tokens" value={totalTokens.toLocaleString()} color="text-blue-500" />
              <StatCard icon={DollarSign} label="Total Cost" value={formatCost(totalCost)} color="text-green-500" />
              <StatCard icon={Clock} label="Avg Latency" value={formatMs(Math.round(avgLatency))} color="text-teal-500" />
            </div>

            <Tabs defaultValue="executions">
              <TabsList>
                <TabsTrigger value="executions">Execution Logs</TabsTrigger>
                <TabsTrigger value="tools">Tool Calls</TabsTrigger>
              </TabsList>
              <TabsContent value="executions">
                <Card>
                  <CardContent className="p-4">
                    {logs.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">No execution logs yet</p>
                    ) : (
                      logs.map((log) => <ExecutionRow key={log.id} log={log} />)
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="tools">
                <Card>
                  <CardContent className="p-4">
                    {calls.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">No tool calls yet</p>
                    ) : (
                      calls.map((call) => <ToolCallRow key={call.id} call={call} />)
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </div>
  );
}
