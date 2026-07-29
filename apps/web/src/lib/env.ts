/**
 * Client-side environment. Vite exposes env vars prefixed with VITE_.
 * In local dev mode (VITE_LOCAL_DEV=1), Supabase vars are optional.
 */

import { isLocalDev } from './supabase-client';

export const env = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string) || 'http://localhost:54321',
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || 'fake-key',
  isLocalDev,
} as const;

/**
 * Get the current Supabase access token for API requests. Reads from the
 * Supabase browser client's session (managed by supabase-js).
 */
export async function getAuthToken(): Promise<string | null> {
  if (isLocalDev) return 'local-dev-token';
  const { supabase } = await import('./supabase-client');
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
