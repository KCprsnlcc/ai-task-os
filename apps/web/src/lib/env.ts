/**
 * Client-side environment. Vite exposes env vars prefixed with VITE_.
 * All vars are required — the app does not run without a real Supabase project.
 */

export const env = {
  apiUrl: (import.meta.env.VITE_API_URL as string | undefined) ?? '/api',
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
} as const;

/**
 * Get the current Supabase access token for API requests. Reads from the
 * Supabase browser client's session (managed by supabase-js).
 */
export async function getAuthToken(): Promise<string | null> {
  const { supabase } = await import('./supabase-client');
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
