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
