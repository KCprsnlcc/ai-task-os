# @ai-task-os/db

Supabase (Postgres) SQL migrations for AI Task OS.

## Applying migrations

Run the SQL files in order against your Supabase project, using **one** of:

1. **Supabase MCP server** (preferred when available):
   ```text
   apply the migration file packages/db/migrations/0001_initial_schema.sql
   apply the migration file packages/db/migrations/0002_rls.sql
   ```
2. **Supabase Dashboard → SQL Editor**: paste each file's contents and run.
3. **Supabase CLI**:
   ```bash
   supabase db push   # if you mirror these into supabase/migrations
   ```

## Files

| File | Purpose |
| ---- | ------- |
| `0001_initial_schema.sql` | Tables, enums, indexes (tasks, categories, labels, task_labels, conversations, messages, tool_calls, execution_logs, user_preferences, notifications, activity_logs, profiles). |
| `0002_rls.sql` | Row Level Security: per-user policies + `updated_at` triggers. |

## Notes

- All tenant-scoped tables carry `user_id uuid references auth.users(id)`.
- RLS enforces per-user isolation for the anon key + JWT. The API server uses
  the **service-role key**, which bypasses RLS — keep that key server-side only.
- Full-text search uses a GIN index over `title || description || notes`.
- Tasks use soft delete (`status`, `archived_at`); conversations are hard-deleted.
- The app exchanges ISO 8601 strings; columns are `timestamptz`.
