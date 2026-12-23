/**
 * Nobody writes to the database with their own login, past the app
 * (`20261223150300_revoke_client_writes.sql`), and the app still can.
 *
 * The migrations that decide the rights run in production order on a real
 * PostgreSQL, with Supabase's default privileges on, so that a table or function
 * that forgets to revoke them shows. Runs in a database of its own.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'

const sql = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
const MIGRATION = sql('migrations/20261223150300_revoke_client_writes.sql')
const UNDO = sql('undo/20261223150300_revoke_client_writes.sql')
const TABLES = ['chat_messages', 'daily_stats', 'food_logs', 'user_settings', 'workout_logs']
const GUEST = randomUUID()
const SIGNED_UP = randomUUID()
const DATABASE = `client_writes_${Date.now()}`
let admin: pg.Client
let db: pg.Client

/** One row per personal table; also what the app's own inserts look like. */
const inserts = (user: string): Record<string, string> => ({
  chat_messages: `insert into public.chat_messages (user_id, content) values ('${user}', 'hi')`,
  daily_stats: `insert into public.daily_stats (user_id, date) values ('${user}', '2000-01-02')`,
  food_logs: `insert into public.food_logs (user_id, date, food_name) values ('${user}', '2000-01-02', 'Rice')`,
  user_settings: `insert into public.user_settings (user_id, target_calories) values ('${user}', 2000)`,
  workout_logs: `insert into public.workout_logs (user_id, date, workout_name) values ('${user}', '2000-01-02', 'Run')`,
})

beforeAll(async () => {
  const url = inject('quickLogDbUrl')
  admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`create database ${DATABASE}`)
  const own = new URL(url)
  own.pathname = `/${DATABASE}`
  db = new pg.Client({ connectionString: own.href })
  await db.connect()
  await db.query(`
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`)
  await db.query(sql('tests/quick-log/base-schema.sql'))
  await db.query(sql('tests/guest/guest-base-schema.sql'))
  // The rest of what the production script and the migrations below name.
  await db.query(`
    drop table public.workout_days cascade;
    create table public.workout_set_logs (
      id             uuid primary key default gen_random_uuid(),
      workout_log_id uuid not null references public.workout_logs (id) on delete cascade,
      exercise_name  text not null,
      set_number     integer not null,
      weight_kg      numeric,
      reps           integer
    );
    create table public.rag_kb_chunks (id uuid primary key);
    create table public.knowledge_base (id uuid primary key);
    create policy "Allow all" on public.knowledge_base using (true);
    create function public.exec_sql(sql text) returns void language plpgsql as 'begin execute sql; end';
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;`)
  for (const file of [
    '20261015134416_restrict_arbitrary_sql_rpc',
    '20261015140111_quick_log_atomic_idempotency',
    '20261015140641_harden_data_access',
    '20261015141138_restrict_backend_tables',
    '20261015141744_restrict_internal_data',
    '20261113090000_finish_training_session_atomic',
    '20261202120000_guest_demo_accounts',
  ]) {
    await db.query(sql(`migrations/${file}.sql`))
  }
  await db.query(
    `insert into auth.users (id, is_anonymous, created_at)
     values ($1, true, now() - interval '4 days'), ($2, false, now() - interval '9 days')`,
    [GUEST, SIGNED_UP]
  )
  for (const user of [GUEST, SIGNED_UP]) {
    for (const insert of Object.values(inserts(user))) await db.query(insert)
  }
})

afterAll(async () => {
  await db?.end()
  await admin?.query(`drop database if exists ${DATABASE}`)
  await admin?.end()
})

/** Runs one statement as PostgREST does for a role, takes it back, and says how it went. */
async function attempt(role: string, user: string, statement: string): Promise<number | string> {
  await db.query('begin')
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
    await db.query(`set local role ${role}`)
    return (await db.query(statement)).rowCount ?? 0
  } catch (error) {
    return (error as { code: string }).code
  } finally {
    await db.query('rollback')
  }
}

/** Insert, update, delete and read of the user's own rows, for each table. */
async function ownRows(role: string, user: string) {
  const result: Record<string, (number | string)[]> = {}
  for (const table of TABLES) {
    // Another day, because daily_stats has one row for each. user_settings has one
    // row per user, which is there already, so its insert is let through but adds none.
    const insert =
      table === 'user_settings'
        ? `${inserts(user)[table]} on conflict do nothing`
        : inserts(user)[table].replace('2000-01-02', '2000-01-03')
    result[table] = [
      await attempt(role, user, insert),
      await attempt(role, user, `update public.${table} set user_id = user_id where user_id = '${user}'`),
      await attempt(role, user, `delete from public.${table} where user_id = '${user}'`),
      await attempt(role, user, `select * from public.${table}`),
    ]
  }
  return result
}

const each = (rights: (number | string)[]) => Object.fromEntries(TABLES.map((t) => [t, rights]))
const writable = { ...each([1, 1, 1, 1]), user_settings: [0, 1, 1, 1] }
const readOnly = each(['42501', '42501', '42501', 1])
const clientRights = async () => (await db.query(sql('tests/client_write_rights.sql'))).rows
const acls = async () =>
  (
    await db.query(
      `select r.grantee, r.table_name, r.column_name, r.privilege_type
         from information_schema.column_privileges as r where r.table_schema = 'public'
       union all
       select r.grantee, r.table_name, null, r.privilege_type
         from information_schema.table_privileges as r where r.table_schema = 'public'
       order by 1, 2, 3, 4`
    )
  ).rows

it('refuses direct writes of a guest and a signed-up user, keeps reading, and can be undone', async () => {
  // The fault: both could write, in these five tables and nowhere else.
  expect(await ownRows('authenticated', GUEST)).toEqual(writable)
  expect(await ownRows('authenticated', SIGNED_UP)).toEqual(writable)
  expect(await clientRights()).toEqual(
    TABLES.map((name) => ({
      kind: 'table',
      name,
      role_name: 'authenticated',
      rights: 'insert, update, delete',
    }))
  )
  const before = await acls()

  await db.query(MIGRATION)
  expect(await ownRows('authenticated', GUEST)).toEqual(readOnly)
  expect(await ownRows('authenticated', SIGNED_UP)).toEqual(readOnly)
  expect(await clientRights()).toEqual([])

  await db.query(UNDO)
  expect(await acls()).toEqual(before)

  await db.query(MIGRATION)
  expect(await clientRights()).toEqual([])
})

it('covers a column added later', async () => {
  await db.query('alter table public.food_logs add column added_later jsonb')
  const write = `update public.food_logs set added_later = '[]'`
  expect(await attempt('authenticated', GUEST, write)).toBe('42501')
  expect(await attempt('service_role', GUEST, write)).toBe(2)
})

it('leaves the paths of the app as they were', async () => {
  // The app's own role, on every table.
  for (const user of [GUEST, SIGNED_UP]) {
    expect(await ownRows('service_role', user)).toEqual({
      ...each([1, 1, 1, 2]),
      user_settings: [0, 1, 1, 2],
    })
  }
  // Quick Log, finishing a workout, Record's edits and deletes, and the refusals.
  await db.query(sql('tests/production_hardening.sql'))
})

it('still removes an expired guest, and an account deleted in Auth, with their logs', async () => {
  const left = async (user: string) => {
    const counts: Record<string, number> = {}
    for (const table of TABLES) {
      const { rows } = await db.query(
        `select count(*)::int as n from public.${table} where user_id::text = $1`,
        [user]
      )
      counts[table] = rows[0].n
    }
    return counts
  }
  await db.query('set role service_role')
  const { rows } = await db.query('select public.delete_expired_guest_accounts() as n')
  await db.query('reset role')
  expect(rows[0].n).toBe(1)
  expect(await left(GUEST)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 0])))
  expect(await left(SIGNED_UP)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 1])))

  await db.query('delete from auth.users where id = $1', [SIGNED_UP])
  expect(await left(SIGNED_UP)).toMatchObject({ food_logs: 0, workout_logs: 0 })
})
