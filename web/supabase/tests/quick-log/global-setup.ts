/**
 * Starts a throwaway PostgreSQL 17 (embedded-postgres), loads the base-schema
 * stand-in and then the production Quick Log migration verbatim (followed by
 * the guest-account stand-ins and migration, for ../guest), and hands
 * the connection string to the tests through QUICK_LOG_TEST_DATABASE_URL.
 *
 * Set QUICK_LOG_TEST_DATABASE_URL yourself to run against another isolated
 * database instead (it must be empty apart from what this setup creates).
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    quickLogDbUrl: string
  }
}

const MIGRATION = path.resolve(
  __dirname,
  '../../migrations/20261015140111_quick_log_atomic_idempotency.sql'
)
const BASE_SCHEMA = path.resolve(__dirname, 'base-schema.sql')
const GUEST_BASE_SCHEMA = path.resolve(__dirname, '../guest/guest-base-schema.sql')
const GUEST_MIGRATION = path.resolve(
  __dirname,
  '../../migrations/20261202120000_guest_demo_accounts.sql'
)

export default async function setup(project: TestProject) {
  let stop: (() => Promise<void>) | undefined
  let url = process.env.QUICK_LOG_TEST_DATABASE_URL

  if (!url) {
    const dir = mkdtempSync(path.join(tmpdir(), 'fitcore-quicklog-pg-'))
    const port = 54000 + Math.floor(Math.random() * 900)
    const server = new EmbeddedPostgres({
      databaseDir: dir,
      user: 'postgres',
      password: 'postgres',
      port,
      persistent: false,
      onLog: () => {},
      onError: () => {},
    })
    await server.initialise()
    await server.start()
    url = `postgres://postgres:postgres@localhost:${port}/postgres`
    stop = async () => {
      await server.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query(readFileSync(BASE_SCHEMA, 'utf8'))
    await client.query(readFileSync(MIGRATION, 'utf8'))
    await client.query(readFileSync(GUEST_BASE_SCHEMA, 'utf8'))
    await client.query(readFileSync(GUEST_MIGRATION, 'utf8'))
  } finally {
    await client.end()
  }

  project.provide('quickLogDbUrl', url)
  return async () => {
    await stop?.()
  }
}
