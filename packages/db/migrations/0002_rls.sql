-- ─────────────────────────────────────────────────────────────────────────────
-- AI Task OS — Schema migration 0002: Row Level Security
--
-- Enables RLS on every tenant-scoped table and adds policies so a user can only
-- see/modify their own rows when connecting with their JWT (anon key + auth).
-- The service-role key (server-side) bypasses RLS entirely.
-- ─────────────────────────────────────────────────────────────────────────────

-- Helper: enable RLS and grant the authenticated role access.
alter table public.profiles          enable row level security;
alter table public.categories        enable row level security;
alter table public.labels            enable row level security;
alter table public.tasks             enable row level security;
alter table public.task_labels       enable row level security;
alter table public.conversations     enable row level security;
alter table public.messages          enable row level security;
alter table public.tool_calls        enable row level security;
alter table public.execution_logs    enable row level security;
alter table public.user_preferences  enable row level security;
alter table public.notifications     enable row level security;
alter table public.activity_logs     enable row level security;

-- ─── Profiles ────────────────────────────────────────────────────────────────
create policy "profiles_select_own"  on public.profiles for select using (auth.uid() = id);
create policy "profiles_insert_own"  on public.profiles for insert with check (auth.uid() = id);
create policy "profiles_update_own"  on public.profiles for update using (auth.uid() = id);

-- ─── Generic per-user policy generator (applied per table) ───────────────────
-- Each table gets SELECT/INSERT/UPDATE/DELETE scoped to user_id = auth.uid().

-- categories
create policy "categories_select_own" on public.categories for select using (auth.uid() = user_id);
create policy "categories_insert_own" on public.categories for insert with check (auth.uid() = user_id);
create policy "categories_update_own" on public.categories for update using (auth.uid() = user_id);
create policy "categories_delete_own" on public.categories for delete using (auth.uid() = user_id);

-- labels
create policy "labels_select_own" on public.labels for select using (auth.uid() = user_id);
create policy "labels_insert_own" on public.labels for insert with check (auth.uid() = user_id);
create policy "labels_update_own" on public.labels for update using (auth.uid() = user_id);
create policy "labels_delete_own" on public.labels for delete using (auth.uid() = user_id);

-- tasks
create policy "tasks_select_own" on public.tasks for select using (auth.uid() = user_id);
create policy "tasks_insert_own" on public.tasks for insert with check (auth.uid() = user_id);
create policy "tasks_update_own" on public.tasks for update using (auth.uid() = user_id);
create policy "tasks_delete_own" on public.tasks for delete using (auth.uid() = user_id);

-- task_labels: allow if the owning task belongs to the user.
create policy "task_labels_all_own" on public.task_labels for all
  using (exists (select 1 from public.tasks t where t.id = task_id and t.user_id = auth.uid()))
  with check (exists (select 1 from public.tasks t where t.id = task_id and t.user_id = auth.uid()));

-- conversations
create policy "conversations_select_own" on public.conversations for select using (auth.uid() = user_id);
create policy "conversations_insert_own" on public.conversations for insert with check (auth.uid() = user_id);
create policy "conversations_update_own" on public.conversations for update using (auth.uid() = user_id);
create policy "conversations_delete_own" on public.conversations for delete using (auth.uid() = user_id);

-- messages
create policy "messages_select_own" on public.messages for select using (auth.uid() = user_id);
create policy "messages_insert_own" on public.messages for insert with check (auth.uid() = user_id);
create policy "messages_update_own" on public.messages for update using (auth.uid() = user_id);
create policy "messages_delete_own" on public.messages for delete using (auth.uid() = user_id);

-- tool_calls
create policy "tool_calls_select_own" on public.tool_calls for select using (auth.uid() = user_id);
create policy "tool_calls_insert_own" on public.tool_calls for insert with check (auth.uid() = user_id);
create policy "tool_calls_update_own" on public.tool_calls for update using (auth.uid() = user_id);
create policy "tool_calls_delete_own" on public.tool_calls for delete using (auth.uid() = user_id);

-- execution_logs
create policy "execution_logs_select_own" on public.execution_logs for select using (auth.uid() = user_id);
create policy "execution_logs_insert_own" on public.execution_logs for insert with check (auth.uid() = user_id);
create policy "execution_logs_delete_own" on public.execution_logs for delete using (auth.uid() = user_id);

-- user_preferences
create policy "user_preferences_select_own" on public.user_preferences for select using (auth.uid() = user_id);
create policy "user_preferences_upsert_own" on public.user_preferences for insert with check (auth.uid() = user_id);
create policy "user_preferences_update_own" on public.user_preferences for update using (auth.uid() = user_id);

-- notifications
create policy "notifications_select_own" on public.notifications for select using (auth.uid() = user_id);
create policy "notifications_insert_own" on public.notifications for insert with check (auth.uid() = user_id);
create policy "notifications_update_own" on public.notifications for update using (auth.uid() = user_id);
create policy "notifications_delete_own" on public.notifications for delete using (auth.uid() = user_id);

-- activity_logs
create policy "activity_logs_select_own" on public.activity_logs for select using (auth.uid() = user_id);
create policy "activity_logs_insert_own" on public.activity_logs for insert with check (auth.uid() = user_id);
create policy "activity_logs_delete_own" on public.activity_logs for delete using (auth.uid() = user_id);

-- ─── updated_at trigger ──────────────────────────────────────────────────────
-- Keep updated_at current on tables that have it.

create or replace function public.touch_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_tasks_updated_at on public.tasks;
create trigger trg_tasks_updated_at before update on public.tasks
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at before update on public.categories
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_conversations_updated_at on public.conversations;
create trigger trg_conversations_updated_at before update on public.conversations
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_user_preferences_updated_at on public.user_preferences;
create trigger trg_user_preferences_updated_at before update on public.user_preferences
  for each row execute function public.touch_updated_at();
