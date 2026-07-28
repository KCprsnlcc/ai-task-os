import { defineConfig } from 'vitest/config';

// Set dummy env vars so env.ts doesn't throw on import during tests.
// The actual Supabase clients are never used (test mode injects InMemoryTaskService).
process.env.SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://localhost:5432';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'test-service-key';
process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ?? 'test-anon-key';
process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY ?? 'test-key';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
  },
});
