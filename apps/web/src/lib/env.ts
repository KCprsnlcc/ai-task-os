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

/**
 * Synchronous token getter — reads from the in-memory session cache. Useful for
 * the initial fetch before the async getSession resolves. Falls back to null.
 */
export function getAuthTokenSync(): string | null {
  // supabase-js stores the session in localStorage; we can read it synchronously.
  try {
    const key = `sb-${env.supabaseUrl.replace(/^https?:\/\//, '').replace(/[^a-z0-9]/gi, '')}-auth-token`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { access_token?: string };
      return parsed.access_token ?? null;
    }
  } catch {
    /* ignore */
  }
  return null;
}
