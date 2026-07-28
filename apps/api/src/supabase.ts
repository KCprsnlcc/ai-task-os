/**
 * Supabase clients.
 *
 * - `adminClient`: service-role key, bypasses RLS. Server-side only.
 * - `authClient`: anon key, used to verify JWTs via `auth.getUser`.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env';

export const adminClient: SupabaseClient = createClient(
  env.supabaseUrl,
  env.supabaseServiceRoleKey,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

export const authClient: SupabaseClient = createClient(
  env.supabaseUrl,
  env.supabaseAnonKey,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
