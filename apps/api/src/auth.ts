/**
 * Auth middleware.
 *
 * Extracts the bearer JWT from the Authorization header and verifies it against
 * Supabase Auth. On success, attaches `userId` to the Hono context variables.
 * In mock mode, assigns a deterministic dev user id so the API is usable
 * without Supabase Auth configured.
 */

import type { Context, Next } from 'hono';
import { authClient } from './supabase';
import { env } from './env';

export interface AuthVars {
  userId: string;
}

const DEV_USER_ID = '00000000-0000-0000-0000-000000000001';

export async function authMiddleware(c: Context, next: Next): Promise<Response | void> {
  if (env.mockMode) {
    c.set('userId', DEV_USER_ID);
    return next();
  }

  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return c.json({ error: 'Missing Authorization header' }, 401);
  }

  const { data, error } = await authClient!.auth.getUser(token);
  if (error || !data.user) {
    return c.json({ error: 'Invalid or expired token' }, 401);
  }
  c.set('userId', data.user.id);
  return next();
}
