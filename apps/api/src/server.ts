/**
 * Hono app assembly + server bootstrap.
 *
 * Wires CORS, JSON error handling, auth middleware, and route groups under
 * `/api`. Starts the Node server on the configured port.
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger as honoLogger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { authMiddleware, type AuthVars } from './auth';
import { tasks } from './routes/tasks';
import { conversations } from './routes/conversations';
import { analytics, preferences, meta } from './routes/meta';
import { agent } from './routes/agent';
import { env } from './env';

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
  c.json({ ok: true, mockMode: env.mockMode, model: env.openRouterModel }),
);

// Auth-protected routes.
const api = new Hono<{ Variables: AuthVars }>();
api.use('*', authMiddleware);
api.route('/tasks', tasks);
api.route('/conversations', conversations);
api.route('/analytics', analytics);
api.route('/preferences', preferences);
api.route('/meta', meta);
api.route('/agent', agent);

app.route('/api', api);

// Global error handler.
app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: err instanceof Error ? err.message : 'Internal server error' }, 500);
});

export default app;

// Bootstrap the HTTP server when run as a direct entry point (not under vitest).
// We avoid `import.meta.url` here because vitest's SSR transform mishandles it.
function shouldBoot(): boolean {
  if (process.env.VITEST) return false;
  if (process.env.NODE_ENV === 'production') return true;
  // dev: boot unless this file is being imported by another module.
  return process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js') || !!process.env.API_BOOT;
}

if (shouldBoot()) {
  serve({ fetch: app.fetch, port: env.port }, (info) => {
    // eslint-disable-next-line no-console
    console.log(`AI Task OS API listening on http://localhost:${info.port} (mockMode=${env.mockMode})`);
  });
}
