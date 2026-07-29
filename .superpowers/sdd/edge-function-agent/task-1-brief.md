# Task 1 Brief: Move SupabaseTaskService to @tusk/shared

## Context
This is the first task in migrating the AI agent from a local Hono API server to a Supabase edge function. The server-side `SupabaseTaskService` (which uses the service-role admin client) needs to move from `apps/api` to `@tusk/shared` so it can be bundled by esbuild for the Deno edge function runtime.

## Steps

### Step 1: Copy the SupabaseTaskService source

Copy the entire contents of `apps/api/src/services/supabase-task-service.ts` to `packages/shared/src/services/supabase-task-service.ts`.

Change the imports at the top from:
```typescript
import type { TaskService, TaskQuery } from '@tusk/shared';
import type {
  Task,
  TaskCreateInput,
  TaskUpdateInput,
  Conversation,
  Message,
  ToolCall,
  ExecutionLog,
  UserPreferences,
  Category,
  Label,
  Analytics,
  Notification,
  NotificationKind,
  ActivityLog,
} from '@tusk/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
```
To relative imports:
```typescript
import type { TaskService, TaskQuery } from '../types';
import type { Task, TaskCreateInput, TaskUpdateInput, Conversation, Message, ToolCall, ExecutionLog, UserPreferences, Category, Label, Analytics, Notification, NotificationKind, ActivityLog } from '../schemas/domain';
import type { SupabaseClient } from '@supabase/supabase-js';
```

Keep everything else identical — all the methods, row mappers, `computeStreak` helper. The `TaskService` and `TaskQuery` types are exported from `../types` (which re-exports from `../schemas/domain`). The domain types (Task, TaskCreateInput, etc.) are in `../schemas/domain`.

### Step 2: Create services barrel export

Create `packages/shared/src/services/index.ts`:
```typescript
export * from './supabase-task-service';
```

### Step 3: Export services from the main barrel

Modify `packages/shared/src/index.ts` — add after the existing exports:
```typescript
export * from './services';
```

The current file is:
```typescript
export * from './schemas/domain';
export * from './constants';
export * from './ai';
```
Add `export * from './services';` at the end.

### Step 4: Add @supabase/supabase-js as devDependency

In `packages/shared/package.json`, add to `devDependencies`:
```json
"@supabase/supabase-js": "^2.46.2"
```

Run: `pnpm install`

### Step 5: Verify typecheck passes

Run: `pnpm --filter @tusk/shared build && pnpm --filter @tusk/shared typecheck`
Expected: PASS with zero errors.

### Step 6: Commit

```bash
git add packages/shared/src/services/ packages/shared/src/index.ts packages/shared/package.json packages/shared/tsconfig.json
git commit -m "refactor: move SupabaseTaskService to @tusk/shared"
```

## Important notes
- The `apps/api/src/services/supabase-task-service.ts` file should NOT be modified or deleted in this task — it will be deleted in Task 5 when `apps/api` is removed.
- The `packages/shared/tsconfig.json` currently has `"include": ["src"]` — the new `services/` directory is inside `src/`, so no tsconfig change is needed.
- The `@tusk/shared` package uses `moduleResolution: "Bundler"` (from tsconfig.base.json), so `@supabase/supabase-js` types will resolve from node_modules.
- Do NOT add `@supabase/supabase-js` to `dependencies` — it's only used as a type import (`import type`), so `devDependencies` is correct. The edge function resolves it at runtime via esm.sh.
