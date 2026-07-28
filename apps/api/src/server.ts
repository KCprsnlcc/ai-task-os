/**
 * Hono app assembly + server bootstrap.
 *
 * Exports `createApp` for test injection (tests can bypass auth + inject a
 * mock TaskService) and `app` (default) for production use.
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger as honoLogger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { authMiddleware, type AuthVars } from './auth';
import { tasks } from './routes/tasks';
import { conversations } from './routes/conversations';
import { analytics, preferences, meta } from './routes/meta';
import { notifications } from './routes/notifications';
import { agent } from './routes/agent';
import { env } from './env';

/**
 * Build the Hono app. When `testMode` is true, auth middleware is replaced
 * with a stub that sets a deterministic dev user id, so tests can exercise
 * routes without real Supabase Auth.
 */
export function createApp(testMode = false): Hono<{ Variables: AuthVars }> {
  const app = new Hono<{ Variables: AuthVars }>();

  app.use('*', honoLogger());
  app.use(
    '/api/*',
    cors({
      origin: (origin) => origin ?? '*',
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  // Health check (no auth).
  app.get('/api/health', (c) =>
    c.json({ ok: true, model: env.openRouterModel }),
  );

  // Auth-protected routes.
  const api = new Hono<{ Variables: AuthVars }>();
  if (testMode) {
    api.use('*', async (c, next) => {
      c.set('userId', '00000000-0000-0000-0000-000000000001');
      return next();
    });
  } else {
    api.use('*', authMiddleware);
  }
  api.route('/tasks', tasks);
  api.route('/conversations', conversations);
  api.route('/analytics', analytics);
  api.route('/preferences', preferences);
  api.route('/meta', meta);
  api.route('/notifications', notifications);
  api.route('/agent', agent);

  app.route('/api', api);

  app.onError((err, c) => {
    console.error('Unhandled error:', err);
    return c.json({ error: err instanceof Error ? err.message : 'Internal server error' }, 500);
  });

  return app;
}

const app = createApp(false);
export default app;

// Bootstrap the HTTP server when run as a direct entry point (not under vitest).
function shouldBoot(): boolean {
  if (process.env.VITEST) return false;
  if (process.env.NODE_ENV === 'production') return true;
  return process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js') || !!process.env.API_BOOT;
}

if (shouldBoot()) {
  serve({ fetch: app.fetch, port: env.port }, (info) => {
    // eslint-disable-next-line no-console
    console.log(`AI Task OS API listening on http://localhost:${info.port}`);
  });
}
