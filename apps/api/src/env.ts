/**
 * Environment configuration. All server-side vars are required — the API does
 * not run without a real Supabase project and an OpenRouter API key.
 */

import { config } from 'dotenv';

config({ path: ['.env.local', '.env'] });

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `Missing required env var: ${name}. Copy .env.example to apps/api/.env and fill in all values.`,
    );
  }
  return v;
}

export const env = {
  port: parseInt(process.env.API_PORT ?? '8787', 10),
  supabaseUrl: required('SUPABASE_URL'),
  supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  supabaseAnonKey: required('SUPABASE_ANON_KEY'),
  openRouterApiKey: required('OPENROUTER_API_KEY'),
  openRouterModel: process.env.OPENROUTER_MODEL ?? 'openai/gpt-4o-mini',
  openRouterBaseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
  nodeEnv: process.env.NODE_ENV ?? 'development',
} as const;

export type Env = typeof env;
