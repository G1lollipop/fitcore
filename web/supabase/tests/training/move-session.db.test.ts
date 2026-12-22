/**
 * Moving a workout that was trained in the app to another day, as `updateWorkoutLog`
 * does it, against the production functions and triggers on a real PostgreSQL. Its
 * sets must stay with it, and a late save from Training must not undo the move.
 *
 * Runs in a database of its own on the server the other tests use.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'

const sql = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
const USER = '11111111-2222-4333-8444-555555555555'
const SESSION = '99999999-2222-4333-8444-555555555555'
const DATABASE = `move_session_${Date.now()}`
let admin: pg.Client
let db: pg.Client

beforeAll(async () => {
  const url = inject('quickLogDbUrl')
  admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`create database ${DATABASE}`)
  const own = new URL(url)
  own.pathname = `/${DATABASE}`
  db = new pg.Client({ connectionString: own.href })
  await db.connect()
  await db.query(sql('tests/quick-log/base-schema.sql'))
  await db.query(sql('tests/guest/guest-base-schema.sql'))
  await db.query(`
    create table public.workout_set_logs (
      id             uuid primary key default gen_random_uuid(),
      workout_log_id uuid not null references public.workout_logs (id) on delete cascade,
      exercise_name  text not null,
      set_number     integer not null,
      weight_kg      numeric,
      reps           integer
    );
    grant select, insert, update, delete on public.workout_set_logs to service_role;`)
  await db.query(sql('migrations/20261015140111_quick_log_atomic_idempotency.sql'))
  await db.query(sql('migrations/20261113090000_finish_training_session_atomic.sql'))
  await db.query(`insert into auth.users (id) values ($1)`, [USER])
  await db.query(`set role service_role`)
})

afterAll(async () => {
  await db?.end()
  await admin?.query(`drop database if exists ${DATABASE}`)
  await admin?.end()
})

const finish = async (revision: number) => {
  const sets = [1, 2].map((n) => ({ exercise_name: 'Squat', set_number: n, weight_kg: 80, reps: 5 }))
  const { rows } = await db.query(
    `select public.finish_training_session($1, $2, $3, '2026-07-07', null, 'Leg day', 40, 300, $4::jsonb) as r`,
    [USER, SESSION, revision, JSON.stringify(sets)]
  )
  return rows[0].r.status
}
const all = async (query: string) => (await db.query(query)).rows

it('takes its sets along, and is not moved back or doubled by a late save', async () => {
  expect(await finish(3)).toBe('saved')
  const sets = await all(`select * from public.workout_set_logs order by set_number`)
  expect(sets).toHaveLength(2)

  await db.query(
    `update public.workout_logs set workout_name = 'Leg day', sets = 2, duration_minutes = 40, calories_burned = 300,
            date = '2026-07-06', logged_at = '2026-07-06T17:30:00Z' where id = $1 and user_id = $2`,
    [SESSION, USER]
  )
  for (const day of ['2026-07-06', '2026-07-07']) {
    await db.query(`select public.recompute_daily_stats($1, $2)`, [USER, day])
  }

  expect(await finish(3)).toBe('conflict')
  expect(await finish(4)).toBe('conflict')
  expect(await all(`select date::text, session_revision from public.workout_logs`)).toEqual([
    { date: '2026-07-06', session_revision: 3 },
  ])
  expect(await all(`select * from public.workout_set_logs order by set_number`)).toEqual(sets)
  expect(
    await all(`select date::text, calories_burned, workout_duration from public.daily_stats order by date`)
  ).toEqual([
    { date: '2026-07-06', calories_burned: 300, workout_duration: 40 },
    { date: '2026-07-07', calories_burned: 0, workout_duration: 0 },
  ])
})
