/**
 * MockLLMClient
 *
 * Deterministic, offline `LLMClient` used for development and tests. It inspects
 * the last user message and emits canned tool calls + a confirmation string —
 * no network, no API key. This is what makes the entire agent harness runnable
 * with zero configuration.
 *
 * The matcher is intentionally simple (keyword based) but covers the canonical
 * requests from the project brief. For anything unmatched it returns a short
 * prose response so the UI still feels alive.
 */

import type { LLMClient, LLMCompletionRequest, LLMCompletionResponse, LLMToolCall } from '../types';

export class MockLLMClient implements LLMClient {
  readonly model = 'mock/gpt-4o-mini';
  private callCount = 0;

  async complete(req: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    this.callCount++;
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
    const text = (lastUser?.content ?? '').toLowerCase();
    const toolCalls = this.matchIntent(text, req);

    // If the previous assistant turn already emitted tool calls, this turn is
    // the follow-up after tool results — produce a final confirmation.
    const hadToolResults = req.messages.some((m) => m.role === 'tool');
    if (hadToolResults || toolCalls.length === 0) {
      const content = this.finalResponse(text, toolCalls.length > 0);
      if (req.stream) req.onDelta?.(content);
      return {
        message: { role: 'assistant', content },
        model: this.model,
        finishReason: 'stop',
        promptTokenCount: Math.ceil(text.length / 4),
        completionTokenCount: Math.ceil(content.length / 4),
        totalTokenCount: Math.ceil((text.length + content.length) / 4),
      };
    }

    const content = '';
    return {
      message: { role: 'assistant', content, toolCalls },
      model: this.model,
      finishReason: 'tool_calls',
      promptTokenCount: Math.ceil(text.length / 4),
      completionTokenCount: 8,
      totalTokenCount: Math.ceil(text.length / 4) + 8,
    };
  }

  private matchIntent(text: string, req: LLMCompletionRequest): LLMToolCall[] {
    const calls: LLMToolCall[] = [];
    const id = () => `call_${this.callCount}_${calls.length}`;

    // Create task: "create a task to ... tomorrow at 3 PM"
    const createMatch = text.match(
      /create (?:a )?(?:task|todo)\b.*?(?:to |called |named |for )?(.+)/,
    );
    if (createMatch && !text.includes('delete') && !isRoadmapRequest(text)) {
      const title = (createMatch[1] ?? '')
        .replace(/^(to|for|called|named)\s+/i, '')
        .replace(/\.$/, '')
        .trim();
      const due = parseRelativeDate(text);
      calls.push({
        id: id(),
        name: 'create_task',
        arguments: JSON.stringify({
          title: title || 'New task',
          priority: priorityFromText(text),
          ...(due ? { dueDate: due } : {}),
        }),
      });
      return calls;
    }

    // Roadmap / plan / breakdown / backlog → bulk_create with concrete tasks.
    // The mock generates a representative set of tasks derived from keywords in
    // the prompt. The real LLM decomposes the request itself; this just keeps
    // dev/test parity for the "agent actually creates tasks" flow.
    if (isRoadmapRequest(text)) {
      const tasks = generateRoadmapTasks(text);
      if (tasks.length > 0) {
        calls.push({
          id: id(),
          name: 'bulk_create',
          arguments: JSON.stringify({ tasks }),
        });
        return calls;
      }
    }

    // Delete every completed task
    if (text.includes('delete') && text.includes('completed')) {
      calls.push({
        id: id(),
        name: 'get_tasks',
        arguments: JSON.stringify({ status: 'completed' }),
      });
      return calls;
    }

    // Show only urgent work
    if (/(show|list|see).*(urgent|high priority)/.test(text)) {
      calls.push({
        id: id(),
        name: 'filter_tasks',
        arguments: JSON.stringify({ priority: 'urgent' }),
      });
      return calls;
    }

    // Summarize this week
    if (/summar|what should i|this week/.test(text)) {
      calls.push({
        id: id(),
        name: 'summarize_tasks',
        arguments: JSON.stringify({ scope: 'this_week' }),
      });
      return calls;
    }

    // Mark all finance-related as completed
    if (/mark.*completed/.test(text) && /finance|related/.test(text)) {
      calls.push({
        id: id(),
        name: 'search_tasks',
        arguments: JSON.stringify({ query: 'finance' }),
      });
      return calls;
    }

    // Reschedule everything due today to Friday
    if (/reschedule|move.*to friday|move.*into next week/.test(text)) {
      const target = text.includes('friday')
        ? nextWeekday(5)
        : text.includes('next week')
          ? nextWeek()
          : nextWeekday(5);
      calls.push({
        id: id(),
        name: 'schedule_tasks',
        arguments: JSON.stringify({ scope: 'due_today', targetDate: target }),
      });
      return calls;
    }

    // Show today / what's due
    if (/today|what'?s due|upcoming/.test(text)) {
      calls.push({
        id: id(),
        name: 'get_tasks',
        arguments: JSON.stringify({ status: 'active', sortField: 'dueDate', sortDirection: 'asc' }),
      });
      return calls;
    }

    void req;
    return calls;
  }

  private finalResponse(text: string, hadTools: boolean): string {
    if (!hadTools) {
      if (text.trim().length === 0) return 'How can I help you stay on top of your tasks?';
      // Out-of-scope: no tool matched. Mirror the friendly in-product message
      // the real model is now prompted to produce (see PromptBuilder rule 9 and
      // ResponseFormatter.OUT_OF_SCOPE_MESSAGE). Keeps dev parity.
      return 'I can only operate your tasks — create, organize, complete, delete, and summarize them. Try "Create a task to finish my proposal tomorrow at 3 PM" or "Delete every completed task".';
    }
    return 'Done. Let me know what else you need.';
  }
}

// ─── Date helpers (deterministic, no external deps) ──────────────────────────

function parseRelativeDate(text: string): string | undefined {
  const now = new Date();
  if (/tomorrow/.test(text)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const time = text.match(/(\d{1,2})\s*(am|pm)/i);
    if (time) {
      let h = parseInt(time[1] ?? '0', 10);
      const ap = (time[2] ?? 'am').toLowerCase();
      if (ap === 'pm' && h !== 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      d.setHours(h, 0, 0, 0);
    }
    return d.toISOString();
  }
  if (/today/.test(text)) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0, 0, 0).toISOString();
  }
  if (/next week/.test(text)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
    return d.toISOString();
  }
  return undefined;
}

function priorityFromText(text: string): 'low' | 'medium' | 'high' | 'urgent' {
  if (/urgent/.test(text)) return 'urgent';
  if (/high/.test(text)) return 'high';
  if (/low/.test(text)) return 'low';
  return 'medium';
}

function nextWeekday(targetDow: number): string {
  const now = new Date();
  const cur = (now.getDay() + 6) % 7; // Mon=0
  const target = (targetDow + 6) % 7;
  let diff = target - cur;
  if (diff <= 0) diff += 7;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

function nextWeek(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  return d.toISOString().slice(0, 10);
}

// ─── Roadmap helpers ─────────────────────────────────────────────────────────

/**
 * Detect whether the user is asking for a roadmap, plan, breakdown, or backlog
 * of tasks (as opposed to a single task or a non-task request). This keeps the
 * mock aligned with PromptBuilder rule 9.
 */
function isRoadmapRequest(text: string): boolean {
  return /\b(roadmap|plan|breakdown|backlog|epics?|milestones?|phases?|development tasks|work items|project plan|sprint plan)\b/i.test(text);
}

/**
 * Generate a representative set of tasks from a roadmap/planning prompt. The
 * mock scans for technology and domain keywords and produces concrete,
 * actionable task titles with priorities and labels. The real LLM does this
 * decomposition itself; this is just for dev/test parity.
 */
function generateRoadmapTasks(text: string): Array<{
  title: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  labels: string[];
  description?: string;
}> {
  const tasks: Array<{
    title: string;
    priority: 'low' | 'medium' | 'high' | 'urgent';
    labels: string[];
    description?: string;
  }> = [];

  // Always start with project initialization tasks.
  tasks.push(
    { title: 'Initialize project repository and monorepo structure', priority: 'high', labels: ['setup'] },
    { title: 'Configure TypeScript, ESLint, and Prettier', priority: 'high', labels: ['setup'] },
    { title: 'Set up environment configuration and .env files', priority: 'medium', labels: ['setup'] },
  );

  // Detect technology keywords and generate matching tasks.
  if (/astro/i.test(text)) {
    tasks.push({ title: 'Set up Astro project with SSR and partial hydration', priority: 'high', labels: ['frontend'] });
  }
  if (/react/i.test(text)) {
    tasks.push({ title: 'Configure React with Vite and TypeScript', priority: 'high', labels: ['frontend'] });
  }
  if (/tailwind/i.test(text)) {
    tasks.push({ title: 'Integrate Tailwind CSS and design system', priority: 'medium', labels: ['frontend'] });
  }
  if (/shadcn|radix/i.test(text)) {
    tasks.push({ title: 'Install shadcn/ui and Radix UI component library', priority: 'medium', labels: ['frontend'] });
  }
  if (/supabase/i.test(text)) {
    tasks.push(
      { title: 'Set up Supabase project and database', priority: 'urgent', labels: ['database'] },
      { title: 'Design database schema with migrations', priority: 'urgent', labels: ['database'] },
      { title: 'Configure Row Level Security policies', priority: 'high', labels: ['database', 'security'] },
      { title: 'Set up Supabase authentication (email, OAuth)', priority: 'high', labels: ['auth'] },
    );
  }
  if (/sanity/i.test(text)) {
    tasks.push({ title: 'Set up Sanity CMS with schemas for marketing pages', priority: 'medium', labels: ['cms'] });
  }
  if (/auth/i.test(text)) {
    tasks.push(
      { title: 'Implement authentication flows (login, signup, password reset)', priority: 'high', labels: ['auth'] },
      { title: 'Add role-based access control (RBAC)', priority: 'high', labels: ['auth', 'security'] },
    );
  }
  if (/dashboard/i.test(text)) {
    tasks.push({ title: 'Build dashboard with KPIs and analytics widgets', priority: 'high', labels: ['frontend'] });
  }
  if (/task.*manag|project.*manag/i.test(text)) {
    tasks.push(
      { title: 'Implement task management module (CRUD, Kanban, list views)', priority: 'high', labels: ['features'] },
      { title: 'Build project management with milestones and budgets', priority: 'medium', labels: ['features'] },
    );
  }
  if (/crm/i.test(text)) {
    tasks.push({ title: 'Build CRM module (leads, pipelines, contacts)', priority: 'medium', labels: ['features'] });
  }
  if (/finance|invoic/i.test(text)) {
    tasks.push({ title: 'Implement finance module (income, expenses, invoices)', priority: 'medium', labels: ['features'] });
  }
  if (/notif/i.test(text)) {
    tasks.push({ title: 'Set up realtime notifications system', priority: 'medium', labels: ['features'] });
  }
  if (/test/i.test(text)) {
    tasks.push({ title: 'Configure Vitest and Playwright test suites', priority: 'medium', labels: ['testing'] });
  }
  if (/ci\/cd|cicd|pipeline/i.test(text)) {
    tasks.push({ title: 'Set up CI/CD pipeline with GitHub Actions', priority: 'medium', labels: ['devops'] });
  }
  if (/deploy/i.test(text)) {
    tasks.push({ title: 'Configure deployment to Vercel', priority: 'medium', labels: ['devops'] });
  }
  if (/seo/i.test(text)) {
    tasks.push({ title: 'Implement SEO best practices (metadata, sitemap, structured data)', priority: 'low', labels: ['seo'] });
  }
  if (/security/i.test(text)) {
    tasks.push({ title: 'Security hardening (CSP, CSRF, rate limiting, audit logs)', priority: 'high', labels: ['security'] });
  }
  if (/doc/i.test(text)) {
    tasks.push({ title: 'Write developer and API documentation', priority: 'low', labels: ['docs'] });
  }

  // Always end with deployment and monitoring.
  tasks.push(
    { title: 'Set up monitoring, logging, and error tracking', priority: 'medium', labels: ['devops'] },
    { title: 'Final QA pass and production deployment', priority: 'urgent', labels: ['devops'] },
  );

  return tasks;
}
