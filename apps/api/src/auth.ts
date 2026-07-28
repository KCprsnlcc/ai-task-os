/**
 * Auth middleware.
 *
 * Extracts the bearer JWT from the Authorization header and verifies it against
 * Supabase Auth. On success, attaches `userId` to the Hono context variables.
 */

import type { Context, Next } from 'hono';
import { authClient } from './supabase';

export interface AuthVars {
  userId: string;
}

export async function authMiddleware(c: Context, next: Next): Promise<Response | void> {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return c.json({ error: 'Missing Authorization header' }, 401);
  }

  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    return c.json({ error: 'Invalid or expired token' }, 401);
  }
  c.set('userId', data.user.id);
  return next();
}
