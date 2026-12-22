// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const tables = vi.hoisted(() => ({}) as Record<string, { data: unknown; error: unknown }>)
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => void) => resolve(tables[table]),
      }
      for (const method of ['select', 'eq', 'order', 'maybeSingle']) query[method] = () => query
      return query
    },
  },
}))

import { buildUserContext } from '@/lib/ai/user-context'

beforeEach(() => {
  tables.user_settings = { data: { age: 30, target_calories: 2400 }, error: null }
  tables.daily_stats = { data: null, error: null }
  tables.food_logs = { data: [], error: null }
  tables.workout_logs = { data: [], error: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('reports nothing failed for a day that is really empty', async () => {
  expect(await buildUserContext('user-1')).toMatchObject({ failed: [], logs: { dietLogs: [], workoutLogs: [] } })
})

it.each([
  ['user_settings', 'settings'],
  ['daily_stats', 'today'],
  ['food_logs', 'meals'],
  ['workout_logs', 'workouts'],
])('names a failed read of %s', async (table, part) => {
  tables[table] = { data: null, error: { message: 'timeout' } }
  expect((await buildUserContext('user-1')).failed).toEqual([part])
})

it('does not pass on the goal or other preferences', async () => {
  tables.user_settings = { data: { age: 30, preferences: { goal: 'lose' } }, error: null }
  expect(JSON.stringify(await buildUserContext('user-1'))).not.toMatch(/lose|preferences/)
})
