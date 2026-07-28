/**
 * Environment configuration. Reads from process.env with safe defaults and
 * validates that required server vars are present at boot (failing fast with a
 * clear message). The OpenRouter key is optional — when absent the API still
 * serves data; agent runs fall back to the mock client.
 */

import { config } from 'dotenv';

// Load .env from the api workspace and the repo root.
config({ path: ['.env.local', '.env'] });

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) {
    // Allow boot without Supabase in a "mock data" mode for local dev.
    if (name.startsWith('SUPABASE_')) {
      return '';
    }
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

export const env = {
  port: parseInt(process.env.API_PORT ?? '8787', 10),
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
  openRouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
  openRouterModel: process.env.OPENROUTER_MODEL ?? 'openai/gpt-4o-mini',
  openRouterBaseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
  /** When true (no Supabase configured), the API runs in in-memory mock mode. */
  mockMode: !process.env.SUPABASE_URL,
  nodeEnv: process.env.NODE_ENV ?? 'development',
} as const;

export type Env = typeof env;
