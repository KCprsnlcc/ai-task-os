/**
 * Task routes: CRUD, lifecycle, bulk operations, listing with filters/sort.
 *
 * All routes require auth (userId attached by middleware). Input is validated
 * with Zod schemas from @ai-task-os/shared. Errors are returned as
 * `{ error, details? }` with appropriate HTTP status.
 */

import { Hono } from 'hono';
import {
  TaskCreateInputSchema,
  TaskUpdateInputSchema,
  PrioritySchema,
} from '@ai-task-os/shared';
import type { TaskQuery } from '@ai-task-os/shared';
import type { AuthVars } from '../auth';
import { getTaskService } from '../services/factory';

export const tasks = new Hono<{ Variables: AuthVars }>();

tasks.get('/', async (c) => {
  const userId = c.get('userId');
  const service = getTaskService();
  const q = c.req.query();
  const query: TaskQuery = {
    status: q.status as TaskQuery['status'],
    priority: q.priority as TaskQuery['priority'],
    categoryId: q.categoryId === 'null' ? null : q.categoryId,
    labels: q.labels ? q.labels.split(',') : undefined,
    dueBefore: q.dueBefore,
    dueAfter: q.dueAfter,
    search: q.search,
    sortField: q.sortField as TaskQuery['sortField'],
    sortDirection: q.sortDirection as TaskQuery['sortDirection'],
    limit: q.limit ? parseInt(q.limit, 10) : undefined,
  };
  const tasks = await service.getTasks(userId, query);
  return c.json({ tasks });
});

tasks.get('/:id', async (c) => {
  const userId = c.get('userId');
  const service = getTaskService();
  const task = await service.getTask(userId, c.req.param('id'));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  return c.json({ task });
});

tasks.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => ({}));
  const parsed = TaskCreateInputSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.issues }, 400);
  const service = getTaskService();
  const task = await service.createTask(userId, parsed.data);
  return c.json({ task }, 201);
});

// ─── Bulk (registered before /:id to avoid param collision) ──────────────────

tasks.post('/bulk/complete', async (c) => {
  const { ids } = await c.req.json().catch(() => ({ ids: [] }));
  if (!Array.isArray(ids)) return c.json({ error: 'ids must be an array' }, 400);
  const res = await getTaskService().bulkComplete(c.get('userId'), ids);
  return c.json(res);
});

tasks.post('/bulk/delete', async (c) => {
  const { ids } = await c.req.json().catch(() => ({ ids: [] }));
  if (!Array.isArray(ids)) return c.json({ error: 'ids must be an array' }, 400);
  const res = await getTaskService().bulkDelete(c.get('userId'), ids);
  return c.json(res);
});

tasks.post('/bulk/archive', async (c) => {
  const { ids } = await c.req.json().catch(() => ({ ids: [] }));
  if (!Array.isArray(ids)) return c.json({ error: 'ids must be an array' }, 400);
  const res = await getTaskService().bulkArchive(c.get('userId'), ids);
  return c.json(res);
});

tasks.post('/bulk/labels', async (c) => {
  const { ids, labels } = await c.req.json().catch(() => ({ ids: [], labels: [] }));
  if (!Array.isArray(ids) || !Array.isArray(labels)) return c.json({ error: 'ids and labels required' }, 400);
  const res = await getTaskService().bulkAssignLabels(c.get('userId'), ids, labels);
  return c.json(res);
});

tasks.post('/bulk/category', async (c) => {
  const { ids, categoryId } = await c.req.json().catch(() => ({ ids: [], categoryId: null }));
  if (!Array.isArray(ids)) return c.json({ error: 'ids required' }, 400);
  const res = await getTaskService().bulkChangeCategory(c.get('userId'), ids, categoryId ?? null);
  return c.json(res);
});

tasks.post('/bulk/priority', async (c) => {
  const { ids, priority } = await c.req.json().catch(() => ({ ids: [], priority: 'medium' }));
  if (!Array.isArray(ids)) return c.json({ error: 'ids required' }, 400);
  const p = PrioritySchema.safeParse(priority);
  if (!p.success) return c.json({ error: 'invalid priority' }, 400);
  const res = await getTaskService().bulkChangePriority(c.get('userId'), ids, p.data);
  return c.json(res);
});

tasks.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => ({}));
  const parsed = TaskUpdateInputSchema.safeParse({ ...body, id: c.req.param('id') });
  if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.issues }, 400);
  const service = getTaskService();
  try {
    const task = await service.updateTask(userId, parsed.data);
    return c.json({ task });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Update failed' }, 404);
  }
});

tasks.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const service = getTaskService();
  try {
    await service.deleteTask(userId, c.req.param('id'));
    return c.json({ deleted: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Delete failed' }, 404);
  }
});

tasks.post('/:id/complete', async (c) => {
  const task = await getTaskService().completeTask(c.get('userId'), c.req.param('id')).catch((e) => null);
  return task ? c.json({ task }) : c.json({ error: 'Not found' }, 404);
});

tasks.post('/:id/uncomplete', async (c) => {
  const task = await getTaskService().uncompleteTask(c.get('userId'), c.req.param('id')).catch((e) => null);
  return task ? c.json({ task }) : c.json({ error: 'Not found' }, 404);
});

tasks.post('/:id/archive', async (c) => {
  const task = await getTaskService().archiveTask(c.get('userId'), c.req.param('id')).catch((e) => null);
  return task ? c.json({ task }) : c.json({ error: 'Not found' }, 404);
});

tasks.post('/:id/restore', async (c) => {
  const task = await getTaskService().restoreTask(c.get('userId'), c.req.param('id')).catch((e) => null);
  return task ? c.json({ task }) : c.json({ error: 'Not found' }, 404);
});

tasks.post('/:id/duplicate', async (c) => {
  try {
    const task = await getTaskService().duplicateTask(c.get('userId'), c.req.param('id'));
    return c.json({ task }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Duplicate failed' }, 404);
  }
});
