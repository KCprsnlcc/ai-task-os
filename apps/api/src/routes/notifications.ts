/** Notification routes. */

import { Hono } from 'hono';
import { NotificationKindSchema } from '@ai-task-os/shared';
import type { AuthVars } from '../auth';
import { getTaskService } from '../services/factory';

export const notifications = new Hono<{ Variables: AuthVars }>();

notifications.get('/', async (c) => {
  const list = await getTaskService().listNotifications(c.get('userId'));
  return c.json({ notifications: list });
});

notifications.post('/', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const kindResult = NotificationKindSchema.safeParse(body.kind);
    if (!kindResult.success) {
      return c.json({ error: 'Invalid kind', details: kindResult.error.issues }, 400);
    }
    if (!body.title || typeof body.title !== 'string') {
      return c.json({ error: 'title is required' }, 400);
    }
    const notification = await getTaskService().createNotification(c.get('userId'), {
      kind: kindResult.data,
      title: body.title,
      body: body.body,
    });
    return c.json({ notification }, 201);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

notifications.patch('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    if (typeof body.read !== 'boolean') {
      return c.json({ error: 'read (boolean) is required' }, 400);
    }
    const notification = await getTaskService().markNotificationRead(c.get('userId'), id, body.read);
    return c.json({ notification });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 404);
  }
});

notifications.delete('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    await getTaskService().deleteNotification(c.get('userId'), id);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
