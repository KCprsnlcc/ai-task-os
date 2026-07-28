/**
 * Client-side environment. Vite exposes env vars prefixed with VITE_.
 * In mock mode (no Supabase URL), the app talks to the API which itself runs
 * in mock mode — no auth, deterministic dev user.
 */

export const env = {
  apiUrl: (import.meta.env.VITE_API_URL as string | undefined) ?? '/api',
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  get mockMode(): boolean {
    return !this.supabaseUrl;
  },
} as const;

/** Auth token for API requests. In mock mode, a dummy bearer is used. */
export function getAuthToken(): string | null {
  if (env.mockMode) return 'dev-token';
  // Supabase persists the session in localStorage; read the access token.
  try {
    const raw = localStorage.getItem('sb-' + (env.supabaseUrl ?? '').replace(/[^a-z0-9]/gi, '') + '-auth-token');
    if (raw) {
      const parsed = JSON.parse(raw) as { access_token?: string };
      return parsed.access_token ?? null;
    }
  } catch {
    /* ignore */
  }
  return null;
}
