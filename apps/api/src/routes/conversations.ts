/** Conversation + message routes. */

import { Hono } from 'hono';
import type { AuthVars } from '../auth';
import { getTaskService } from '../services/factory';

export const conversations = new Hono<{ Variables: AuthVars }>();

conversations.get('/', async (c) => {
  const list = await getTaskService().listConversations(c.get('userId'));
  return c.json({ conversations: list });
});

conversations.post('/', async (c) => {
  const { title } = await c.req.json().catch(() => ({ title: undefined }));
  const conv = await getTaskService().createConversation(c.get('userId'), title);
  return c.json({ conversation: conv }, 201);
});

conversations.get('/:id', async (c) => {
  const conv = await getTaskService().getConversation(c.get('userId'), c.req.param('id'));
  if (!conv) return c.json({ error: 'Not found' }, 404);
  return c.json({ conversation: conv });
});

conversations.patch('/:id', async (c) => {
  const patch = await c.req.json().catch(() => ({}));
  try {
    const conv = await getTaskService().updateConversation(c.get('userId'), c.req.param('id'), patch);
    return c.json({ conversation: conv });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Failed' }, 404);
  }
});

conversations.delete('/:id', async (c) => {
  await getTaskService().deleteConversation(c.get('userId'), c.req.param('id'));
  return c.json({ deleted: true });
});

conversations.get('/:id/messages', async (c) => {
  const messages = await getTaskService().listMessages(c.get('userId'), c.req.param('id'));
  return c.json({ messages });
});

conversations.post('/:id/messages', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!body.role || !body.content) {
    return c.json({ error: 'role and content are required' }, 400);
  }
  const msg = await getTaskService().appendMessage(c.get('userId'), {
    conversationId: c.req.param('id'),
    role: body.role,
    content: body.content,
    toolCalls: body.toolCalls ?? [],
  });
  return c.json({ message: msg }, 201);
});
