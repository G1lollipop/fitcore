// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Result = { data: unknown; error: unknown }
const db = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  calls: [] as { table: string; steps: unknown[][] }[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      const call = { table, steps: [] as unknown[][] }
      db.calls.push(call)
      const query: Record<string, unknown> = {
        then: (resolve: (value: Result) => void) => resolve(db.tables[table]),
      }
      for (const method of [
        'select',
        'eq',
        'gte',
        'lte',
        'order',
        'limit',
        'maybeSingle',
        'abortSignal',
      ]) {
        query[method] = (...args: unknown[]) => {
          call.steps.push([method, ...args])
          return query
        }
      }
      return query
    },
  },
}))

import { CONTEXT_WAIT_MS } from '@/lib/ai/coach-limits'
import { readWorkouts } from '@/lib/ai/coach/training-history'
import { buildUserContext } from '@/lib/ai/coach/user-context'

const food = (date: string, calories: number) => ({
  id: date,
  date,
  food_name: 'Rice',
  calories,
  protein: 5,
  carbs: 9,
  fat: 1,
  logged_at: `${date}T18:00:00Z`,
})
const ownPlan = { name: 'PPL', creator_id: 'user-1', structure: { days: [] } }

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T04:30:00Z') }) // Still December 22 in Chicago.
  db.calls.length = 0
  db.tables.user_settings = {
    data: {
      age: 30,
      target_calories: 2400,
      preferences: { goal: 'lose', customTargets: true, bodyUnits: 'imperial', secret: 'x' },
      workout_plans: ownPlan,
    },
    error: null,
  }
  db.tables.food_logs = { data: [], error: null }
  db.tables.workout_logs = { data: [], error: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('reports nothing failed for a day that is really empty', async () => {
  const context = await buildUserContext('user-1')
  expect(context).toMatchObject({
    failed: [],
    today: { foods: 0 },
    logs: { dietLogs: [], workoutLogs: [] },
  })
  expect(context.earlierDays.map((day) => day.date)).toEqual([
    '2026-12-21',
    '2026-12-20',
    '2026-12-19',
    '2026-12-18',
    '2026-12-17',
    '2026-12-16',
  ])
})

it('passes on the goal, units, custom targets, plan and local time, but no other preference', async () => {
  const context = await buildUserContext('user-1')
  expect(context).toMatchObject({
    now: { date: '2026-12-22', time: '22:30' },
    goal: 'lose',
    units: { body: 'imperial', gym: null },
    targets: { calories: 2400, custom: true },
    plan: { name: 'PPL' },
  })
  expect(JSON.stringify(context)).not.toContain('secret')
})

it('reads exactly today and the six days before', async () => {
  await buildUserContext('user-1')
  const logs = db.calls.filter(({ table }) => table !== 'user_settings')
  expect(logs).toHaveLength(2)
  for (const { steps } of logs) {
    expect(steps).toContainEqual(['gte', 'date', '2026-12-16'])
    expect(steps).toContainEqual(['lte', 'date', '2026-12-22'])
  }
})

it('puts one time limit on all three reads', async () => {
  const limit = new AbortController().signal
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit)
  await buildUserContext('user-1')
  expect(timeout.mock.calls).toEqual([[CONTEXT_WAIT_MS]])
  for (const { steps } of db.calls) expect(steps).toContainEqual(['abortSignal', limit])
})

it('does not take a plan without its days for a week of rest', async () => {
  db.tables.user_settings.data = { workout_plans: { ...ownPlan, structure: null } }
  expect((await buildUserContext('user-1')).plan).toEqual({ name: 'PPL', structure: null })
})

it('adds up each day from its own entries', async () => {
  db.tables.food_logs.data = [
    food('2026-12-21', 500),
    food('2026-12-21', 700),
    food('2026-12-22', 300),
  ]
  const { today, earlierDays, logs } = await buildUserContext('user-1')
  expect(today).toMatchObject({ foods: 1, calories: 300 })
  expect(earlierDays[0]).toMatchObject({ foods: 2, calories: 1200 })
  expect(logs.dietLogs).toHaveLength(1)
})

it.each([
  ['user_settings', ['settings', 'plan']],
  ['food_logs', ['meals']],
  ['workout_logs', ['workouts']],
])('names a failed read of %s', async (table, parts) => {
  db.tables[table] = { data: null, error: { message: 'timeout' } }
  expect((await buildUserContext('user-1')).failed).toEqual(parts)
})

it('never passes on a plan of someone else', async () => {
  db.tables.user_settings.data = {
    workout_plans: { ...ownPlan, name: 'Private', creator_id: 'user-2' },
  }
  const context = await buildUserContext('user-1')
  expect(context).toMatchObject({ plan: null, failed: ['plan'] })
  expect(JSON.stringify(context)).not.toContain('Private')
})

it('starts every read from the signed-in user, in no more than three requests', async () => {
  await buildUserContext('user-1')
  expect(db.calls).toHaveLength(3)
  const { signal } = new AbortController()
  await readWorkouts('user-1', signal)
  expect(db.calls).toHaveLength(4)
  for (const { steps } of db.calls) {
    expect(steps.filter(([method]) => method === 'eq')).toEqual([['eq', 'user_id', 'user-1']])
  }
  expect(db.calls[3]).toMatchObject({
    table: 'workout_logs',
    steps: expect.arrayContaining([['abortSignal', signal]]),
  })
})

it('answers null when the workouts could not be read', async () => {
  db.tables.workout_logs = { data: null, error: { message: 'timeout' } }
  expect(await readWorkouts('user-1', new AbortController().signal)).toBeNull()
})
