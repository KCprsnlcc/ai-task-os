/**
 * useAuth — subscribes to Supabase auth state changes and exposes the session,
 * user, loading state, and signOut function.
 *
 * In local dev mode, auto-creates a fake session so the app is usable without
 * a real Supabase project.
 */

import { useEffect, useState, useCallback } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, isLocalDev } from '@/lib/supabase-client';

export interface AuthState {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const LOCAL_USER: User = {
  id: 'local-dev-user',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'dev@localhost',
  app_metadata: {},
  user_metadata: {},
  created_at: new Date().toISOString(),
} as unknown as User;

const LOCAL_SESSION: Session = {
  access_token: 'local-dev-token',
  refresh_token: 'local-dev-refresh',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: 'bearer',
  user: LOCAL_USER,
} as unknown as Session;

export function useAuth(): AuthState {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isLocalDev) {
      setSession(LOCAL_SESSION);
      setLoading(false);
      return;
    }

    // Get initial session.
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    // Subscribe to auth state changes.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setLoading(false);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const signOut = useCallback(async () => {
    if (isLocalDev) {
      setSession(null);
      return;
    }
    await supabase.auth.signOut();
    setSession(null);
  }, []);

  return {
    session,
    user: session?.user ?? null,
    loading,
    signOut,
  };
}
