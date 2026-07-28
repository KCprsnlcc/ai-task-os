/** AnalyticsView — productivity metrics dashboard. */

import { CheckCircle2, Flame, TrendingUp, Clock, Target, AlertCircle } from 'lucide-react';
import { Card, CardContent, Skeleton } from '@/components/ui';
import { useAnalytics } from '@/hooks/use-tasks';
import { cn } from '@/lib/utils';

export function AnalyticsView() {
  const { data, isLoading } = useAnalytics();

  if (isLoading || !data) {
    return (
      <div className="grid grid-cols-2 gap-4 p-4 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
      </div>
    );
  }

  const stats = [
    { label: 'Completed Today', value: data.completedToday, icon: CheckCircle2, color: 'text-primary' },
    { label: 'This Week', value: data.completedThisWeek, icon: TrendingUp, color: 'text-blue-500' },
    { label: 'This Month', value: data.completedThisMonth, icon: Target, color: 'text-purple-500' },
    { label: 'Streak', value: `${data.streakDays}d`, icon: Flame, color: 'text-orange-500' },
    { label: 'Avg Completion', value: data.averageCompletionMinutes ? `${Math.round(data.averageCompletionMinutes)}m` : '—', icon: Clock, color: 'text-teal-500' },
    { label: 'Overdue', value: data.totalOverdue, icon: AlertCircle, color: 'text-destructive' },
  ];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="border-b px-4 py-3">
        <h1 className="text-base font-semibold">Analytics</h1>
        <p className="text-xs text-muted-foreground">Your productivity at a glance</p>
      </div>
      <div className="p-4">
        <Card className="mb-4 overflow-hidden">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">Productivity Score</p>
              <p className="mt-1 text-4xl font-bold">{data.productivityScore}</p>
              <p className="text-xs text-muted-foreground">out of 100 · based on weekly completion</p>
            </div>
            <div className="relative flex h-24 w-24 items-center justify-center">
              <svg className="h-24 w-24 -rotate-90" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="42" fill="none" stroke="hsl(var(--muted))" strokeWidth="8" />
                <circle
                  cx="50" cy="50" r="42" fill="none" stroke="hsl(var(--primary))" strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={`${(data.productivityScore / 100) * 264} 264`}
                />
              </svg>
              <span className="absolute text-lg font-semibold">{data.productivityScore}%</span>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          {stats.map((s) => (
            <Card key={s.label}>
              <CardContent className="flex items-center gap-3 p-4">
                <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg bg-muted', s.color)}>
                  <s.icon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-2xl font-semibold">{s.value}</p>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Active: {data.totalActive} · Overdue: {data.totalOverdue}
        </p>
      </div>
    </div>
  );
}
