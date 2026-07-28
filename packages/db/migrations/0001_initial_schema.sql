-- ─────────────────────────────────────────────────────────────────────────────
-- AI Task OS — Schema migration 0001: initial tables
--
-- Apply this in the Supabase SQL editor (or via the Supabase MCP server).
-- Idempotent-ish: uses CREATE TABLE IF NOT EXISTS. Run in order with 0002.
--
-- Design:
--  - All tenant-scoped tables carry a `user_id` column (uuid, references auth.users).
--  - Row Level Security is enabled on every table; policies restrict rows to the
--    owning user. The API server uses the service-role key (bypasses RLS) for
--    cross-user admin operations; the web client uses the anon key + the user's
--    JWT, so RLS enforces per-user isolation.
--  - Timestamps are timestamptz; the app exchanges ISO 8601 strings.
--  - Soft delete via status/archived_at for tasks; conversations are hard-deleted.
-- ─────────────────────────────────────────────────────────────────────────────

create extension if not exists "pgcrypto";

-- ─── Enums ───────────────────────────────────────────────────────────────────

do $$ begin
  create type task_priority as enum ('low', 'medium', 'high', 'urgent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type task_status as enum ('active', 'completed', 'archived');
exception when duplicate_object then null; end $$;

do $$ begin
  create type message_role as enum ('user', 'assistant', 'system', 'tool');
exception when duplicate_object then null; end $$;

do $$ begin
  create type tool_call_status as enum ('pending', 'validated', 'executing', 'success', 'failed', 'rolled_back');
exception when duplicate_object then null; end $$;

do $$ begin
  create type notification_kind as enum ('info', 'success', 'warning', 'error');
exception when duplicate_object then null; end $$;

do $$ begin
  create type theme as enum ('light', 'dark', 'system');
exception when duplicate_object then null; end $$;

-- ─── users mirror (profile) ──────────────────────────────────────────────────
-- auth.users is managed by Supabase Auth; this optional profile table holds
-- app-level denormalised fields. RLS: a user can read/update only their row.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── categories ──────────────────────────────────────────────────────────────

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_categories_user on public.categories(user_id);

-- ─── labels ──────────────────────────────────────────────────────────────────

create table if not exists public.labels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now()
);
create index if not exists idx_labels_user on public.labels(user_id);
create unique index if not exists uniq_labels_user_name on public.labels(user_id, name);

-- ─── tasks ───────────────────────────────────────────────────────────────────

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  description text check (char_length(description) <= 5000),
  notes text check (char_length(notes) <= 5000),
  priority task_priority not null default 'medium',
  status task_status not null default 'active',
  category_id uuid references public.categories(id) on delete set null,
  due_date timestamptz,
  reminder_at timestamptz,
  estimated_minutes integer check (estimated_minutes >= 0 and estimated_minutes <= 100000),
  completed_at timestamptz,
  archived_at timestamptz,
  "order" integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes optimising the common access patterns.
create index if not exists idx_tasks_user on public.tasks(user_id);
create index if not exists idx_tasks_user_status on public.tasks(user_id, status);
create index if not exists idx_tasks_user_priority on public.tasks(user_id, priority);
create index if not exists idx_tasks_user_due on public.tasks(user_id, due_date);
create index if not exists idx_tasks_user_updated on public.tasks(user_id, updated_at desc);
create index if not exists idx_tasks_user_created on public.tasks(user_id, created_at desc);
create index if not exists idx_tasks_user_category on public.tasks(user_id, category_id);
-- Full-text search over title + description + notes.
create index if not exists idx_tasks_search on public.tasks
  using gin (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || coalesce(notes,'')));

-- ─── task_labels (join) ──────────────────────────────────────────────────────

create table if not exists public.task_labels (
  task_id uuid not null references public.tasks(id) on delete cascade,
  label_id uuid not null references public.labels(id) on delete cascade,
  primary key (task_id, label_id)
);
create index if not exists idx_task_labels_label on public.task_labels(label_id);

-- ─── conversations ───────────────────────────────────────────────────────────

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_conversations_user_updated on public.conversations(user_id, updated_at desc);
create index if not exists idx_conversations_user_pinned on public.conversations(user_id, pinned);

-- ─── messages ────────────────────────────────────────────────────────────────

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role message_role not null,
  content text not null default '',
  tool_call_ids text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists idx_messages_conversation on public.messages(conversation_id, created_at);

-- ─── tool_calls (observability) ──────────────────────────────────────────────

create table if not exists public.tool_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete cascade,
  tool_name text not null,
  arguments jsonb not null default '{}',
  result jsonb,
  status tool_call_status not null,
  error text,
  correlation_id text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  retry_count integer not null default 0
);
create index if not exists idx_tool_calls_user on public.tool_calls(user_id, started_at desc);
create index if not exists idx_tool_calls_correlation on public.tool_calls(correlation_id);

-- ─── execution_logs (observability) ──────────────────────────────────────────

create table if not exists public.execution_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  correlation_id text not null,
  timestamp timestamptz not null default now(),
  latency_ms integer not null default 0,
  model text,
  prompt_token_count integer,
  completion_token_count integer,
  total_token_count integer,
  estimated_cost_usd numeric(12,8),
  selected_tool text,
  arguments jsonb,
  result jsonb,
  error text,
  retry_count integer not null default 0
);
create index if not exists idx_execution_logs_user on public.execution_logs(user_id, timestamp desc);
create index if not exists idx_execution_logs_correlation on public.execution_logs(correlation_id);

-- ─── user_preferences ────────────────────────────────────────────────────────

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  theme theme not null default 'system',
  default_priority task_priority not null default 'medium',
  default_view text not null default 'today',
  ai_model text not null default 'openai/gpt-4o-mini',
  streaming_enabled boolean not null default true,
  notifications_enabled boolean not null default true,
  keyboard_shortcuts_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ─── notifications ───────────────────────────────────────────────────────────

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind notification_kind not null default 'info',
  title text not null,
  body text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_notifications_user on public.notifications(user_id, created_at desc);

-- ─── activity_logs ───────────────────────────────────────────────────────────

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_activity_logs_user on public.activity_logs(user_id, created_at desc);
