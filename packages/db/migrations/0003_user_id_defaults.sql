-- ─────────────────────────────────────────────────────────────────────────────
-- Tusk — Schema migration 0003: user_id defaults from auth.uid()
--
-- Sets user_id columns to default to auth.uid() so browser-side inserts
-- (anon key + JWT) automatically populate user_id without the client
-- passing it explicitly. The service-role key (server-side) bypasses RLS
-- and sets user_id manually, but the default is harmless in that case.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.categories alter column user_id set default auth.uid();
alter table public.labels alter column user_id set default auth.uid();
alter table public.tasks alter column user_id set default auth.uid();
alter table public.conversations alter column user_id set default auth.uid();
alter table public.messages alter column user_id set default auth.uid();
alter table public.tool_calls alter column user_id set default auth.uid();
alter table public.execution_logs alter column user_id set default auth.uid();
alter table public.user_preferences alter column user_id set default auth.uid();
alter table public.notifications alter column user_id set default auth.uid();
alter table public.activity_logs alter column user_id set default auth.uid();
