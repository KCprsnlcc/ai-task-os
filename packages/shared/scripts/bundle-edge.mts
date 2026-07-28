/**
 * esbuild bundler for the Supabase edge function.
 *
 * Bundles @tusk/shared (AI harness, schemas, SupabaseTaskService) into a
 * single ESM file for the Deno runtime. zod and zod-to-json-schema are
 * inlined. @supabase/supabase-js is marked external (resolved by the Deno
 * import map at runtime via esm.sh).
 */
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path, { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../../../supabase/functions/agent-run');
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
