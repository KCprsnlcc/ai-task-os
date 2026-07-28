/**
 * Supabase clients.
 *
 * - `adminClient`: service-role key, bypasses RLS. Server-side only. Used by
 *   the SupabaseTaskService for all data operations.
 * - `authClient`: anon key, used only to verify JWTs via `auth.getUser`.
 *
 * In mock mode (no Supabase configured) both are null and the API falls back to
 * an in-memory TaskService + a dev user.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env';

export const adminClient: SupabaseClient | null = env.supabaseUrl
  ? createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

export const authClient: SupabaseClient | null = env.supabaseUrl && env.supabaseAnonKey
  ? createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;
