import { describe, it, expect } from 'vitest';
import { TaskSchema, TaskCreateInputSchema, AnalyticsSchema } from '../schemas/domain';

describe('domain schemas', () => {
  it('parses a valid task', () => {
    const task = {
      id: 't1',
      userId: 'u1',
      title: 'Test',
      priority: 'high',
      status: 'active',
      labels: ['a'],
      order: 0,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    expect(TaskSchema.parse(task).priority).toBe('high');
  });

  it('rejects invalid priority', () => {
    const res = TaskCreateInputSchema.safeParse({ title: 'X', priority: 'banana' });
    expect(res.success).toBe(false);
  });

  it('applies defaults', () => {
    const parsed = TaskCreateInputSchema.parse({ title: 'X' });
    expect(parsed.priority).toBe('medium');
    expect(parsed.labels).toEqual([]);
  });

  it('parses analytics', () => {
    const a = AnalyticsSchema.parse({
      completedToday: 1,
      completedThisWeek: 2,
      completedThisMonth: 3,
      productivityScore: 50,
      streakDays: 1,
      totalActive: 4,
      totalOverdue: 0,
    });
    expect(a.productivityScore).toBe(50);
  });
});
