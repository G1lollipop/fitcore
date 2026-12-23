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

it('takes edits like a session once it has a revision, when it was saved without one', async () => {
  const id = '77777777-2222-4333-8444-555555555555'
  await db.query(
    `insert into public.workout_logs (id, user_id, date, workout_name, sets, duration_minutes, calories_burned, logged_at)
     values ($1, $2, '2026-07-09', 'Leg day', 1, 40, 300, '2026-07-09T17:30:00Z')`,
    [id, USER]
  )
  await db.query(
    `insert into public.workout_set_logs (workout_log_id, exercise_name, set_number, reps) values ($1, 'Squat', 1, 5)`,
    [id]
  )
  const edit = async (revision: number, reps: number[]) => {
    await db.query(
      `update public.workout_logs set session_revision = 0 where id = $1 and user_id = $2 and session_revision is null`,
      [id, USER]
    )
    const sets = reps.map((n, i) => ({ exercise_name: 'Squat', set_number: i + 1, weight_kg: null, reps: n }))
    const { rows } = await db.query(
      `select public.finish_training_session($1, $2, $3, '2026-07-09', null, 'Leg day', 40, 300, $4::jsonb) as r`,
      [USER, id, revision, JSON.stringify(sets)]
    )
    return rows[0].r.status
  }
  expect(await edit(1_000_001, [5, 6])).toBe('saved')
  expect(await edit(1_000_001, [5, 6])).toBe('unchanged')
  // A second tab that was opened on the same sets.
  expect(await edit(1_000_001, [9])).toBe('conflict')
  expect(await all(`select reps from public.workout_set_logs where workout_log_id = '${id}' order by set_number`))
    .toEqual([{ reps: 5 }, { reps: 6 }])
  expect(await all(`select date::text, logged_at from public.workout_logs where id = '${id}'`)).toEqual([
    { date: '2026-07-09', logged_at: new Date('2026-07-09T17:30:00Z') },
  ])
})

it('is corrected under its own id, and no later save from Training undoes that', async () => {
  // As `editWorkoutSets` sends it: a revision far above any that a device counts to.
  const id = '88888888-2222-4333-8444-555555555555'
  const save = async (revision: number, reps: number[], day = '2026-07-08') => {
    const sets = reps.map((n, i) => ({ exercise_name: 'Squat', set_number: i + 1, weight_kg: 80, reps: n }))
    const { rows } = await db.query(
      `select public.finish_training_session($1, $2, $3, $4, null, 'Leg day', 40, 300, $5::jsonb) as r`,
      [USER, id, revision, day, JSON.stringify(sets)]
    )
    return rows[0].r.status
  }
  const stored = async () => ({
    workouts: await all(
      `select date::text, logged_at, sets from public.workout_logs where id = '${id}'`
    ),
    reps: (
      await all(`select reps from public.workout_set_logs where workout_log_id = '${id}' order by set_number`)
    ).map((row) => row.reps),
  })
  expect(await save(3, [5, 5])).toBe('saved')
  const [first] = (await stored()).workouts

  expect(await save(1_000_004, [6, 5, 4])).toBe('saved')
  const edited = { workouts: [{ ...first, sets: 3 }], reps: [6, 5, 4] }
  expect(await stored()).toEqual(edited)

  // The same again after a lost answer, another edit made at once, and a phone that goes on.
  expect(await save(1_000_004, [6, 5, 4])).toBe('unchanged')
  expect(await save(1_000_004, [9])).toBe('conflict')
  expect(await save(9, [5, 5, 5])).toBe('stale')
  expect(await stored()).toEqual(edited)
  expect(
    await all(`select calories_burned, workout_duration from public.daily_stats where date = '2026-07-08'`)
  ).toEqual([{ calories_burned: 300, workout_duration: 40 }])
})
