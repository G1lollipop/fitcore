/**
 * The sample data of a guest ("Try the demo") account, written by the real
 * `seedGuestDemo` into a real PostgreSQL: the daily totals it writes itself are
 * the ones the production function works out from the rows, and a failed attempt
 * can be repeated without leaving anything twice.
 *
 * `supabase.from` is replaced by an adapter that runs each write as its own
 * statement, as PostgREST does. Runs in a database of its own.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, inject, it, vi } from 'vitest'

const { from } = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from } }))

import { seedGuestDemo } from '@/lib/demo/seed-guest'

const sql = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
const GUEST = '11111111-2222-4333-8444-555555555555'
const DATABASE = `seed_guest_${Date.now()}`
let admin: pg.Client
let db: pg.Pool
/** The table whose next write fails. */
let broken: string | null = null
let writes: string[] = []

type Row = Record<string, unknown>

async function run(table: string, text: string, values: unknown[]) {
  writes.push(table)
  if (broken === table) {
    broken = null
    return { error: { message: `${table} is down` } }
  }
  try {
    await db.query(text, values)
    return { error: null }
  } catch (error) {
    return { error: { message: (error as Error).message } }
  }
}

function insert(table: string, input: Row | Row[]) {
  const rows = [input].flat()
  const columns = Object.keys(rows[0])
  // The table's own column types, as PostgREST reads them.
  return run(
    table,
    `insert into public.${table} (${columns}) select ${columns}
       from jsonb_populate_recordset(null::public.${table}, $1::jsonb)`,
    [JSON.stringify(rows)]
  )
}

beforeAll(async () => {
  const url = inject('quickLogDbUrl')
  admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`create database ${DATABASE}`)
  const own = new URL(url)
  own.pathname = `/${DATABASE}`
  db = new pg.Pool({ connectionString: own.href })
  await db.query(sql('tests/quick-log/base-schema.sql'))
  await db.query(sql('tests/guest/guest-base-schema.sql'))
  // The other production columns the sample fills.
  await db.query(`
    create table public.workout_set_logs (
      id             uuid primary key default gen_random_uuid(),
      workout_log_id uuid not null references public.workout_logs (id) on delete cascade,
      exercise_name  text not null,
      set_number     integer not null,
      weight_kg      numeric,
      reps           integer,
      logged_at      timestamptz not null default now()
    );
    alter table public.workout_plans
      add description text, add goal text, add experience_level text, add frequency_per_week integer,
      add duration_weeks integer, add plan_type text, add completed_sessions integer,
      add is_ai_generated boolean, add structure jsonb;
    alter table public.user_settings
      add gender text, add age integer, add height numeric, add weight numeric, add activity_level text,
      add preferences jsonb, add target_protein integer, add target_carbs integer, add target_fat integer,
      add current_plan_start_date date;`)
  await db.query(sql('migrations/20261015140111_quick_log_atomic_idempotency.sql'))
  await db.query(sql('migrations/20261223200000_food_logs_meal.sql'))
  await db.query(`insert into auth.users (id, is_anonymous) values ($1, true)`, [GUEST])

  from.mockImplementation((table: string) => ({
    insert: (rows: Row | Row[]) => insert(table, rows),
    upsert: (row: Row) => insert(table, row),
    delete: () => ({
      eq: (column: string, value: string) =>
        run(table, `delete from public.${table} where ${column} = $1`, [value]),
    }),
  }))
})

afterAll(async () => {
  await db?.end()
  await admin?.query(`drop database if exists ${DATABASE}`)
  await admin?.end()
})

beforeEach(() => {
  writes = []
})

const all = async (query: string) => (await db.query(query)).rows
const TOTALS = `select date::text, total_calories, total_protein, total_carbs, total_fat,
                       calories_burned, workout_duration from public.daily_stats order by date`
const counts = async () =>
  (
    await all(`select (select count(*)::int from public.workout_plans) as plans,
                      (select count(*)::int from public.food_logs) as foods,
                      (select count(*)::int from public.workout_logs) as workouts,
                      (select count(*)::int from public.workout_set_logs) as sets,
                      (select count(*)::int from public.user_settings) as settings`)
  )[0]

it('is marked as done only when everything was written, and a second attempt leaves nothing twice', async () => {
  broken = 'food_logs'
  await expect(seedGuestDemo(GUEST, true)).rejects.toThrow('food_logs is down')
  expect(await counts()).toMatchObject({ plans: 1, settings: 0 })

  broken = 'workout_set_logs'
  await expect(seedGuestDemo(GUEST)).rejects.toThrow('workout_set_logs is down')
  expect(await counts()).toMatchObject({ plans: 1, workouts: 15, sets: 0, settings: 0 })

  await seedGuestDemo(GUEST)
  const stored = await counts()
  expect(stored).toMatchObject({ plans: 1, workouts: 15, settings: 1 })
  expect(
    await all(`select s.preferences, s.target_calories, p.creator_id
                 from public.user_settings s join public.workout_plans p on p.id = s.current_plan_id`)
  ).toEqual([{ preferences: { goal: 'gain' }, target_calories: 2940, creator_id: GUEST }])
  // Every set hangs off a workout that has as many as it says.
  expect(
    await all(`select w.id from public.workout_logs w left join public.workout_set_logs s on s.workout_log_id = w.id
                group by w.id having count(s.id) <> w.sets`)
  ).toEqual([])

  await seedGuestDemo(GUEST)
  expect(await counts()).toEqual(stored)
})

it('writes the daily totals the database works out from the same rows', async () => {
  await seedGuestDemo(GUEST)
  const written = await all(TOTALS)
  expect(written.length).toBeGreaterThanOrEqual(21)
  await all(`select public.recompute_daily_stats('${GUEST}', date) from public.daily_stats`)
  expect(await all(TOTALS)).toEqual(written)
})

it('asks a new account for nothing but its own six writes', async () => {
  await db.query(`delete from public.user_settings; delete from public.workout_logs; delete from public.food_logs;
                  delete from public.daily_stats; delete from public.workout_plans`)
  await seedGuestDemo(GUEST, true)
  expect(writes).toEqual([
    'workout_plans',
    'food_logs',
    'daily_stats',
    'workout_logs',
    'workout_set_logs',
    'user_settings',
  ])
})
