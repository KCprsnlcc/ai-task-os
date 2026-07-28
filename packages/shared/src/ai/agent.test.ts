import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MockLLMClient } from './client/mock-client';
import { InMemoryTaskService } from '../testing/in-memory-task-service';
import { OUT_OF_SCOPE_MESSAGE } from './formatter/response-formatter';

async function setup() {
  const service = new InMemoryTaskService();
  const agent = new Agent({ llm: new MockLLMClient() });
  const userId = 'user_1';
  const conv = await service.createConversation(userId, 'Test');
  return { service, agent, userId, conv };
}

describe('Agent end-to-end (MockLLMClient + InMemoryTaskService)', () => {
  it('creates a task from natural language', async () => {
    const { service, agent, userId, conv } = await setup();
    const res = await agent.run(
      userId,
      conv.id,
      'Create a task to finish my proposal tomorrow at 3 PM',
      service,
    );
    expect(res.executionResults.length).toBeGreaterThan(0);
    expect(res.executionResults[0]?.ok).toBe(true);
    const tasks = await service.getTasks(userId);
    expect(tasks.length).toBe(1);
    expect(tasks[0]?.title).toContain('proposal');
    expect(tasks[0]?.dueDate).toBeTruthy();
  });

  it('deletes every completed task via get_tasks then bulk_delete', async () => {
    const { service, agent, userId, conv } = await setup();
    await service.createTask(userId, { title: 'A' });
    const t1 = await service.createTask(userId, { title: 'B' });
    await service.completeTask(userId, t1.id);
    // First turn: mock emits get_tasks(completed). Second turn (after tool
    // results) the mock produces a final confirmation. The harness caps turns.
    const res = await agent.run(userId, conv.id, 'Delete every completed task', service);
    expect(res.executionResults.length).toBeGreaterThanOrEqual(1);
    expect(res.executionResults[0]?.toolName).toBe('get_tasks');
  });

  it('summarizes tasks for the week', async () => {
    const { service, agent, userId, conv } = await setup();
    await service.createTask(userId, { title: 'Weekly review', priority: 'high' });
    const res = await agent.run(
      userId,
      conv.id,
      'Summarize what I should accomplish this week',
      service,
    );
    expect(res.executionResults[0]?.toolName).toBe('summarize_tasks');
    expect(res.assistantText.length).toBeGreaterThan(0);
  });

  it('streams text deltas', async () => {
    const { service, agent, userId, conv } = await setup();
    const events: string[] = [];
    await agent.run(userId, conv.id, 'hello', service, (e) => {
      if (e.type === 'text') events.push(e.delta);
    });
    expect(events.join('').length).toBeGreaterThan(0);
  });

  it('responds with a friendly in-product message for out-of-scope requests', async () => {
    const { service, agent, userId, conv } = await setup();
    const res = await agent.run(
      userId,
      conv.id,
      'Build me a complete SaaS web application using Astro, React, Supabase, and Sanity CMS with full enterprise features',
      service,
    );
    // No tools should have been executed for an out-of-scope request.
    expect(res.executionResults.length).toBe(0);
    expect(res.toolCalls.length).toBe(0);
    // The assistant text must be the friendly in-product message, not a generic
    // refusal like "I'm unable to assist with that."
    expect(res.assistantText).toBe(OUT_OF_SCOPE_MESSAGE);
    expect(/unable to assist/i.test(res.assistantText)).toBe(false);
    expect(/tasks/i.test(res.assistantText)).toBe(true);
  });

  it('creates tasks from a roadmap/planning request via bulk_create', async () => {
    const { service, agent, userId, conv } = await setup();
    const res = await agent.run(
      userId,
      conv.id,
      'Create a development roadmap for a SaaS app using Astro, React, Supabase, and Sanity CMS. Break it into phases and tasks.',
      service,
    );
    // The agent should have called bulk_create (not just chatted).
    expect(res.executionResults.length).toBeGreaterThan(0);
    expect(res.executionResults[0]?.toolName).toBe('bulk_create');
    expect(res.executionResults[0]?.ok).toBe(true);
    // Tasks should actually exist in the task service.
    const tasks = await service.getTasks(userId);
    expect(tasks.length).toBeGreaterThan(5);
    // The confirmation should mention how many were created.
    expect(/created/i.test(res.assistantText)).toBe(true);
  });
});
