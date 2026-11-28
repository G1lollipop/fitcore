import { defineConfig } from 'vitest/config'
import path from 'path'

/**
 * Integrity tests against a real, throwaway PostgreSQL (embedded-postgres):
 * `npm run test:db`. Kept out of the default `npm test` run because they start
 * a database server.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['supabase/tests/**/*.db.test.ts'],
    globalSetup: ['./supabase/tests/quick-log/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      'server-only': path.resolve(__dirname, 'vitest.server-only.mock.ts'),
    },
  },
})
