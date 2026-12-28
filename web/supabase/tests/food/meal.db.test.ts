/**
 * The foods of a photographed meal on `food_logs`, against the production migration on a
 * real PostgreSQL: rows from before are untouched, only well-formed meals are stored, and
 * who may read or write what is as before.
 *
 * Runs in a database of its own on the server the other tests use.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { asStoredMeal } from '@/lib/metrics/stored-meal'
import { storedMealSchema } from '@/lib/validation/stored-meal'

const sql = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
const USER = '11111111-2222-4333-8444-555555555555'
const OTHER = '21111111-2222-4333-8444-555555555555'
const DATABASE = `food_meal_${Date.now()}`
let admin: pg.Client
let db: pg.Client
let before: { rows: unknown[]; rights: unknown[] }

const rights = async () => [
  ...(
    await db.query(
      `select grantee, privilege_type from information_schema.role_table_grants
        where table_name = 'food_logs' order by 1, 2`
    )
  ).rows,
  ...(await db.query(`select relrowsecurity from pg_class where relname = 'food_logs'`)).rows,
  ...(await db.query(`select policyname, cmd, roles, qual, with_check from pg_policies where tablename = 'food_logs'`))
    .rows,
]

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
  await db.query(`
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create policy "own food_logs" on public.food_logs for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);`)
  await db.query(`insert into auth.users (id) values ($1), ($2)`, [USER, OTHER])
  await db.query(
    `insert into public.food_logs (user_id, date, food_name, calories) values ($1, '2026-07-07', 'toast', 120)`,
    [USER]
  )
  before = { rows: (await db.query('select * from public.food_logs')).rows, rights: await rights() }
  await db.query(sql('migrations/20261223200000_food_logs_meal.sql'))
})

afterAll(async () => {
  await db?.end()
  await admin?.query(`drop database if exists ${DATABASE}`)
  await admin?.end()
})

const EGGS = { name: 'Eggs', amount: '2 eggs', calories: 140, protein: 12, carbs: 1, fat: 10, portion: 1 }
const MEAL = { name: 'English breakfast', portion: 0.5, foods: [EGGS, { ...EGGS, name: 'Beans', portion: 0 }] }

const store = async (meal: unknown) => {
  try {
    const { rows } = await db.query(
      `insert into public.food_logs (user_id, date, food_name, meal)
       values ($1, '2026-07-08', 'meal', $2::jsonb) returning meal`,
      [USER, meal === null ? null : JSON.stringify(meal)]
    )
    return rows[0].meal
  } catch (error) {
    return (error as { constraint?: string }).constraint
  }
}

it('leaves the rows, rights and policies from before as they were', async () => {
  const { rows } = await db.query(`select * from public.food_logs where date = '2026-07-07'`)
  expect(rows).toEqual(before.rows.map((row) => ({ ...(row as object), meal: null })))
  expect(await rights()).toEqual(before.rights)
})

it('stores a meal exactly, and none', async () => {
  expect(await store(MEAL)).toEqual(MEAL)
  expect(await store(null)).toBeNull()
  const fraction = { ...MEAL, foods: [{ ...EGGS, calories: 133.33333333333334 }] }
  expect(await store(fraction)).toEqual(fraction)
})

it('stores the largest meal the app can send', async () => {
  const parts = Array.from({ length: 12 }, () => ({
    ...EGGS,
    name: '\u0001'.repeat(300),
    amount: '麺'.repeat(24),
    calories: 33333.333333333336,
  }))
  const meal = asStoredMeal(
    '蛋'.repeat(400),
    parts,
    parts.map(() => 1),
    1
  )
  expect(storedMealSchema.safeParse(meal).success).toBe(true)
  expect(await store(meal)).toEqual(meal)
})

const food = (change: object) => ({ ...MEAL, foods: [EGGS, { ...EGGS, ...change }] })
describe('refuses in the database and in the app', () => {
  it.each<[string, unknown]>([
    ['a list', [MEAL]],
    ['a text', 'eggs'],
    ['a JSON null', undefined],
    ['nothing in it', {}],
    ['no name', { portion: 1, foods: [EGGS] }],
    ['an empty name', { ...MEAL, name: '' }],
    ['a name that is a number', { ...MEAL, name: 5 }],
    ['a long name', { ...MEAL, name: 'x'.repeat(201) }],
    ['no portion', { name: 'x', foods: [EGGS] }],
    ['nothing eaten of the whole', { ...MEAL, portion: 0 }],
    ['a portion as text', { ...MEAL, portion: '1' }],
    ['no foods', { ...MEAL, foods: [] }],
    ['foods that are not a list', { ...MEAL, foods: EGGS }],
    ['13 foods', { ...MEAL, foods: Array(13).fill(EGGS) }],
    ['a food that is a text', { ...MEAL, foods: [EGGS, 'beans'] }],
    ['a food that is a list', { ...MEAL, foods: [EGGS, [EGGS]] }],
    ['foods in a list in the list', { ...MEAL, foods: [[EGGS]] }],
    ['another key', { ...MEAL, photo: 'x' }],
    ['another key in a food', food({ note: 'x' })],
    ['a food without a name', food({ name: undefined })],
    ['a food with a long name', food({ name: 'x'.repeat(101) })],
    ['a long amount', food({ amount: 'x'.repeat(25) })],
    ['an amount that is a number', food({ amount: 2 })],
    ['a food without calories', food({ calories: undefined })],
    ['calories as text', food({ calories: '140' })],
    ['negative fat', food({ fat: -1 })],
    ['far too much', food({ protein: 100001 })],
    ['another portion', food({ portion: 0.3 })],
    ['no portion of a food', food({ portion: undefined })],
    ['a list of portions', food({ portion: [1] })],
    ['a list of names', food({ name: ['Eggs'] })],
  ])('%s', async (_, meal) => {
    const sent = meal === undefined ? 'null' : JSON.stringify(meal)
    const refused = await db
      .query(
        `insert into public.food_logs (user_id, date, food_name, meal) values ($1, '2026-07-08', 'x', $2::jsonb)`,
        [USER, sent]
      )
      .then(
        () => null,
        (error) => error.constraint
      )
    expect(refused).toBe('food_logs_meal_check')
    if (meal !== undefined) expect(storedMealSchema.safeParse(meal).success).toBe(false)
  })
})

it('keeps a meal from everybody but its user', async () => {
  await db.query('begin')
  await db.query('set local role authenticated')
  await db.query(`select set_config('test.uid', $1, true)`, [OTHER])
  expect((await db.query('select meal from public.food_logs')).rows).toEqual([])
  expect((await db.query('update public.food_logs set meal = null')).rowCount).toBe(0)
  await db.query('rollback')
})

it('is undone by dropping the column', async () => {
  await db.query('begin')
  await db.query('alter table public.food_logs drop column if exists meal')
  const { rows } = await db.query(`select * from public.food_logs where date = '2026-07-07'`)
  expect(rows).toEqual(before.rows)
  expect((await db.query(`select 1 from pg_constraint where conname = 'food_logs_meal_check'`)).rows).toEqual([])
  await db.query('rollback')
})
