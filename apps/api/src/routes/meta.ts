/** Analytics, preferences, labels, categories routes. */

import { Hono } from 'hono';
import { UserPreferencesSchema } from '@ai-task-os/shared';
import type { AuthVars } from '../auth';
import { getTaskService } from '../services/factory';

export const analytics = new Hono<{ Variables: AuthVars }>();
analytics.get('/', async (c) => {
  const data = await getTaskService().getAnalytics(c.get('userId'));
  return c.json({ analytics: data });
});

export const preferences = new Hono<{ Variables: AuthVars }>();
preferences.get('/', async (c) => {
  const data = await getTaskService().getPreferences(c.get('userId'));
  return c.json({ preferences: data });
});
preferences.patch('/', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = UserPreferencesSchema.partial().safeParse(body);
  if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.issues }, 400);
  const data = await getTaskService().updatePreferences(c.get('userId'), parsed.data);
  return c.json({ preferences: data });
});

export const meta = new Hono<{ Variables: AuthVars }>();
meta.get('/labels', async (c) => {
  const labels = await getTaskService().listLabels(c.get('userId'));
  return c.json({ labels });
});
meta.get('/categories', async (c) => {
  const categories = await getTaskService().listCategories(c.get('userId'));
  return c.json({ categories });
});
meta.post('/categories', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const category = await getTaskService().createCategory(c.get('userId'), {
      name: body.name,
      color: body.color,
    });
    return c.json({ category });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
meta.patch('/categories/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const category = await getTaskService().updateCategory(c.get('userId'), id, {
      name: body.name,
      color: body.color,
    });
    return c.json({ category });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
meta.delete('/categories/:id', async (c) => {
  try {
    const id = c.req.param('id');
    await getTaskService().deleteCategory(c.get('userId'), id);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
meta.post('/labels', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const label = await getTaskService().createLabel(c.get('userId'), {
      name: body.name,
      color: body.color,
    });
    return c.json({ label });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
meta.patch('/labels/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const label = await getTaskService().updateLabel(c.get('userId'), id, {
      name: body.name,
      color: body.color,
    });
    return c.json({ label });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
meta.delete('/labels/:id', async (c) => {
  try {
    const id = c.req.param('id');
    await getTaskService().deleteLabel(c.get('userId'), id);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

// ─── Activity logs & execution observability (reads) ─────────────────────────

meta.get('/activity-logs', async (c) => {
  const limit = parseLimit(c.req.query('limit'));
  const logs = await getTaskService().listActivityLogs(c.get('userId'), limit);
  return c.json({ activityLogs: logs });
});

meta.post('/activity-logs', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    if (!body.action || typeof body.action !== 'string') {
      return c.json({ error: 'action is required' }, 400);
    }
    const log = await getTaskService().logActivity(c.get('userId'), {
      action: body.action,
      entityType: body.entityType,
      entityId: body.entityId,
      metadata: body.metadata,
    });
    return c.json({ activityLog: log }, 201);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

meta.get('/execution-logs', async (c) => {
  const limit = parseLimit(c.req.query('limit'));
  const logs = await getTaskService().listExecutionLogs(c.get('userId'), limit);
  return c.json({ executionLogs: logs });
});

meta.get('/tool-calls', async (c) => {
  const limit = parseLimit(c.req.query('limit'));
  const calls = await getTaskService().listToolCalls(c.get('userId'), limit);
  return c.json({ toolCalls: calls });
});

function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}
