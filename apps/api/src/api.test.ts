/**
 * API integration tests using Hono's app instance + an injected in-memory
 * TaskService. Tests run in testMode (auth stubbed, no real Supabase needed).
 *
 * Covers: health, task CRUD, lifecycle, bulk, conversations, agent run (mock),
 * labels, message persistence.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createApp } from '../src/server';
import { setTaskServiceForTests } from '../src/services/factory';
import { setAgentForTests } from '../src/routes/agent';
import { InMemoryTaskService } from '@ai-task-os/shared/testing';
import { Agent, MockLLMClient, ConsoleExecutionLogger } from '@ai-task-os/shared';

// Inject an in-memory service so tests don't need real Supabase.
const service = new InMemoryTaskService();
setTaskServiceForTests(service);

// Inject a mock agent so tests don't need real OpenRouter.
setAgentForTests(new Agent({ llm: new MockLLMClient(), logger: new ConsoleExecutionLogger() }));

// Test mode bypasses auth with a deterministic dev user id.
const app = createApp(true);
const AUTH = { Authorization: 'Bearer test' };

async function req(path: string, init?: RequestInit): Promise<Response> {
  return app.request(path, { headers: AUTH, ...init });
}
async function json(res: Response): Promise<any> {
  return res.json();
}

describe('API health', () => {
  it('GET /api/health returns ok', async () => {
    const res = await req('/api/health');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ok).toBe(true);
  });
});

describe('Tasks CRUD', () => {
  let id: string;

  it('POST /api/tasks creates a task', async () => {
    const res = await req('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test task', priority: 'high' }),
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.task.title).toBe('Test task');
    expect(body.task.priority).toBe('high');
    expect(body.task.status).toBe('active');
    id = body.task.id;
  });

  it('GET /api/tasks/:id returns the task', async () => {
    const res = await req(`/api/tasks/${id}`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.task.id).toBe(id);
  });

  it('GET /api/tasks lists tasks', async () => {
    const res = await req('/api/tasks?status=active');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(Array.isArray(body.tasks)).toBe(true);
    expect(body.tasks.some((t: any) => t.id === id)).toBe(true);
  });

  it('PATCH /api/tasks/:id updates the task', async () => {
    const res = await req(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated title' }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.task.title).toBe('Updated title');
  });

  it('validates input — rejects empty title', async () => {
    const res = await req('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/tasks/:id/complete completes the task', async () => {
    const res = await req(`/api/tasks/${id}/complete`, { method: 'POST' });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.task.status).toBe('completed');
    expect(body.task.completedAt).toBeTruthy();
  });

  it('DELETE /api/tasks/:id deletes the task', async () => {
    const res = await req(`/api/tasks/${id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.deleted).toBe(true);
  });
});

describe('Labels', () => {
  it('creates a task with labels and lists them', async () => {
    const res = await req('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Labelled task', labels: ['work', 'urgent'] }),
    });
    expect(res.status).toBe(201);
    const task = (await json(res)).task;
    expect(task.labels).toEqual(['work', 'urgent']);

    // List should include the labels.
    const list = await req('/api/tasks?status=active');
    const body = await json(list);
    const found = body.tasks.find((t: any) => t.id === task.id);
    expect(found.labels).toEqual(['work', 'urgent']);
  });
});

describe('Bulk operations', () => {
  it('bulk complete + bulk delete', async () => {
    const ids: string[] = [];
    for (const t of ['Bulk A', 'Bulk B']) {
      const res = await req('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: t }),
      });
      ids.push((await json(res)).task.id);
    }
    const c = await req('/api/tasks/bulk/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    expect(c.status).toBe(200);
    expect((await json(c)).updated).toBeGreaterThan(0);

    const d = await req('/api/tasks/bulk/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    expect(d.status).toBe(200);
    expect((await json(d)).deleted).toBeGreaterThan(0);
  });
});

describe('Conversations + messages', () => {
  let convId: string;

  it('creates a conversation', async () => {
    const res = await req('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test conv' }),
    });
    expect(res.status).toBe(201);
    convId = (await json(res)).conversation.id;
  });

  it('POST /conversations/:id/messages appends a message', async () => {
    const res = await req(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user', content: 'Hello AI', toolCalls: [] }),
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.message.role).toBe('user');
    expect(body.message.content).toBe('Hello AI');
  });

  it('GET /conversations/:id/messages lists messages', async () => {
    const res = await req(`/api/conversations/${convId}/messages`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.messages.length).toBeGreaterThan(0);
    expect(body.messages.some((m: any) => m.content === 'Hello AI')).toBe(true);
  });

  it('runs the agent (non-stream) and executes a tool', async () => {
    const res = await req('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: convId,
        message: 'Create a task to write tests tomorrow',
        stream: false,
      }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.toolCalls.length).toBeGreaterThan(0);
    expect(body.executionResults[0].ok).toBe(true);
    expect(body.correlationId).toBeTruthy();
  });
});

describe('Analytics + preferences', () => {
  it('GET /api/analytics returns metrics', async () => {
    const res = await req('/api/analytics');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(typeof body.analytics.completedToday).toBe('number');
    expect(typeof body.analytics.productivityScore).toBe('number');
  });

  it('GET /api/preferences returns defaults', async () => {
    const res = await req('/api/preferences');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.preferences.theme).toBe('system');
  });

  it('PATCH /api/preferences updates theme', async () => {
    const res = await req('/api/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.preferences.theme).toBe('dark');
  });
});
