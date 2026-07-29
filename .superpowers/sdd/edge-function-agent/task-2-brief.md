# Task 2 Brief: Create the esbuild bundle script

## Context
This is Task 2 of the edge function migration. Task 1 moved `SupabaseTaskService` to `@tusk/shared`. Now we need an esbuild script that bundles `@tusk/shared` into a single ESM file for the Deno runtime (Supabase edge functions). `zod` and `zod-to-json-schema` get inlined; `@supabase/supabase-js` is external (resolved by Deno import map at runtime via esm.sh).

## Steps

### Step 1: Add esbuild as a devDependency

In `packages/shared/package.json`, add to `devDependencies`:
```json
"esbuild": "^0.24.0"
```

Run: `pnpm install`

### Step 2: Create the bundle script

Create `packages/shared/scripts/bundle-edge.mts`:
```typescript
/**
 * esbuild bundler for the Supabase edge function.
 *
 * Bundles @tusk/shared (AI harness, schemas, SupabaseTaskService) into a
 * single ESM file for the Deno runtime. zod and zod-to-json-schema are
 * inlined. @supabase/supabase-js is marked external (resolved by the Deno
 * import map at runtime via esm.sh).
 */
import { build } from 'esbuild';
import { mkdir, dirname } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../../supabase/functions/agent-run');
const outFile = path.join(outDir, 'edge-bundle.js');

await mkdir(dirname(outFile), { recursive: true });

await build({
  entryPoints: [path.resolve(__dirname, '../src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: outFile,
  external: ['@supabase/supabase-js'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});

console.log(`Edge bundle written to ${outFile}`);
```

### Step 3: Add build:edge script to package.json

In `packages/shared/package.json`, add to `scripts`:
```json
"build:edge": "tsx scripts/bundle-edge.mts"
```

### Step 4: Run the bundle script to verify it works

Run: `pnpm --filter @tusk/shared build:edge`
Expected: Creates `supabase/functions/agent-run/edge-bundle.js` with no errors. The file should contain bundled JS.

### Step 5: Add edge-bundle.js to .gitignore

In `.gitignore` (repo root), add after the "Build outputs" section:
```
# Edge function bundle (generated)
supabase/functions/agent-run/edge-bundle.js
```

### Step 6: Commit

```bash
git add packages/shared/scripts/ packages/shared/package.json .gitignore pnpm-lock.yaml
git commit -m "build: add esbuild bundle script for edge function"
```

## Important notes
- `tsx` is already a devDependency of `@tusk/shared` — no need to add it.
- The `pnpm-workspace.yaml` already has `allowBuilds: esbuild: true` so esbuild is allowed to run install scripts.
- The output path is `supabase/functions/agent-run/edge-bundle.js` — this is relative to the repo root, two levels up from `packages/shared/scripts/`.
- Do NOT create the `supabase/functions/agent-run/` directory manually — the script creates it via `mkdir`.
- The bundle file is generated (gitignored) — do NOT commit it.
