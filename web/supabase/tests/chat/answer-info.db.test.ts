/**
 * `chat_messages.answer_info` against the production migration on a real PostgreSQL: rows,
 * rights and policies from before stay as they are, it never waits long for the table, and
 * what is stored goes with its message.
 *
 * Runs in a database of its own on the server the other tests use.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'

const sql = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
const MIGRATION = sql('migrations/20261225190000_chat_messages_answer_info.sql')
const GUEST = '11111111-2222-4333-8444-555555555555'
const OTHER = '21111111-2222-4333-8444-555555555555'
const DATABASE = `answer_info_${Date.now()}`
const INFO = {
  mode: 'knowledge',
  citations: [{ title: 'Protein', source: 'protein.txt', snippet: 'Eat “enough”.' }],
}
let admin: pg.Client
let db: pg.Client
let other: pg.Client

const all = async (query: string) => (await db.query(query)).rows
const state = async () => ({
  rows: await all('select id, user_id, content from public.chat_messages order by content'),
  // Unchanged as long as the table was not rewritten.
  file: await all(`select pg_relation_filenode('public.chat_messages') as file`),
  rights: await all(
    `select grantee, privilege_type from information_schema.role_table_grants where table_name = 'chat_messages' order by 1, 2`
  ),
  security: await all(`select relrowsecurity from pg_class where oid = 'public.chat_messages'::regclass`),
  policies: await all(
    `select policyname, cmd, roles, qual, with_check from pg_policies where tablename = 'chat_messages'`
  ),
})
const store = (user: string, info: string | null) =>
  db
    .query(
      'insert into public.chat_messages (user_id, content, answer_info) values ($1, $2, $3::jsonb) returning answer_info',
      [user, 'new', info]
    )
    .then(
      ({ rows }) => rows[0].answer_info,
      (error) => error.constraint
    )

beforeAll(async () => {
  const url = inject('quickLogDbUrl')
  admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`create database ${DATABASE}`)
  const own = new URL(url)
  own.pathname = `/${DATABASE}`
  db = new pg.Client({ connectionString: own.href })
  other = new pg.Client({ connectionString: own.href })
  await db.connect()
  await other.connect()
  await db.query(sql('tests/quick-log/base-schema.sql'))
  await db.query(sql('migrations/20261015140111_quick_log_atomic_idempotency.sql'))
  await db.query(sql('tests/guest/guest-base-schema.sql'))
  await db.query(sql('migrations/20261202120000_guest_demo_accounts.sql'))
  // As the access migrations leave the table.
  await db.query(`
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    alter table public.chat_messages enable row level security;
    revoke all on table public.chat_messages from public, anon, authenticated;
    grant select on table public.chat_messages to authenticated;
    create policy "own chat_messages" on public.chat_messages for all to authenticated
      using ((select auth.uid())::text = user_id) with check ((select auth.uid())::text = user_id);`)
  await db.query(
    `insert into auth.users (id, is_anonymous, created_at) values ($1, true, now() - interval '4 days'), ($2, false, now())`,
    [GUEST, OTHER]
  )
  await db.query(`insert into public.chat_messages (user_id, content) values ($1, 'question'), ($1, 'answer')`, [OTHER])
})

afterAll(async () => {
  await other?.end()
  await db?.end()
  await admin?.query(`drop database if exists ${DATABASE}`)
  await admin?.end()
})

it('gives up when the table is busy, then runs and leaves everything from before as it was', async () => {
  const before = await state()
  await other.query('begin; select 1 from public.chat_messages')
  await expect(db.query(MIGRATION)).rejects.toMatchObject({ code: '55P03' })
  await db.query('rollback')
  await other.query('rollback')
  expect(
    await all(
      `select 1 from pg_attribute where attrelid = 'public.chat_messages'::regclass and attname = 'answer_info'`
    )
  ).toEqual([])

  await db.query(MIGRATION)
  expect(await state()).toEqual(before)
  expect(await all('select answer_info from public.chat_messages')).toEqual([
    { answer_info: null },
    { answer_info: null },
  ])
  expect(await all(`select convalidated from pg_constraint where conname = 'chat_messages_answer_info_check'`)).toEqual(
    [{ convalidated: true }]
  )
})

it('stores what the app sends, and refuses what is no object or far too large', async () => {
  const sized = (length: number) =>
    JSON.stringify({ ...INFO, citations: [{ ...INFO.citations[0], snippet: 'x'.repeat(length) }] })
  expect(await store(OTHER, JSON.stringify(INFO))).toEqual(INFO)
  expect(await store(OTHER, null)).toBeNull()
  expect(await store(OTHER, sized(16000))).toEqual(JSON.parse(sized(16000)))
  for (const wrong of ['[]', '"text"', 'null', '5', sized(17000)]) {
    expect(await store(OTHER, wrong), wrong.slice(0, 20)).toBe('chat_messages_answer_info_check')
  }
})

it('is read by its own user only, and written by no client', async () => {
  await db.query('begin')
  await db.query(`select set_config('test.uid', $1, true)`, [GUEST])
  await db.query('set local role authenticated')
  expect(await all('select answer_info from public.chat_messages')).toEqual([])
  await db.query(`select set_config('test.uid', $1, true)`, [OTHER])
  expect(await all('select answer_info from public.chat_messages where answer_info is not null')).toHaveLength(2)
  await expect(db.query('update public.chat_messages set answer_info = null')).rejects.toMatchObject({ code: '42501' })
  await db.query('rollback')
})

it('goes when the chat is cleared and when an expired guest is deleted', async () => {
  const left = (user: string) => all(`select 1 from public.chat_messages where user_id = '${user}'`)
  await store(GUEST, JSON.stringify(INFO))
  await db.query('set role service_role')
  expect(await all('select public.delete_expired_guest_accounts() as n')).toEqual([{ n: 1 }])
  await db.query(`delete from public.chat_messages where user_id = '${OTHER}' and answer_info is not null`)
  await db.query('reset role')
  expect(await left(GUEST)).toEqual([])
  expect(await left(OTHER)).toHaveLength(3)
})

it('is undone by dropping the column, which takes the check with it', async () => {
  const before = await state()
  await db.query('alter table public.chat_messages drop column if exists answer_info')
  expect(await state()).toEqual(before)
  expect(await all(`select 1 from pg_constraint where conname = 'chat_messages_answer_info_check'`)).toEqual([])
})
