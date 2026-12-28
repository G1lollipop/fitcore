// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  plan: {} as Record<string, unknown>,
  writes: [] as Record<string, unknown>[],
}))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1', isGuest: false }),
}))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      let written: Row | null = null
      const write = (values: Row) => (
        h.writes.push(values),
        (written = { ...h.plan, ...values }),
        query
      )
      const answer = async () => ({ data: written ?? h.plan, error: null })
      const query = {
        select: () => query,
        eq: () => query,
        insert: write,
        update: write,
        single: answer,
        maybeSingle: answer,
      }
      return query
    },
  },
}))

import { rowsToStructure, starterWeekRows } from '@/lib/plans/editor-rows'
import type { PlanDay, PlanExercise } from '@/lib/plans/types'
import { changePlan, createCustomPlan } from '../plans'

const ID = '11111111-1111-4111-8111-111111111111'
const squat: PlanExercise = { name: 'Squat', sets: 5, reps_min: 5, reps_max: 5, weight: 100 }
const rest: PlanDay = { name: 'Rest', rest_day: true, exercises: [] }
const week = (exercises: PlanExercise[], name = 'Legs'): PlanDay[] => [
  { name, rest_day: false, exercises },
  rest,
  rest,
  rest,
  rest,
  rest,
  rest,
]
const many = (n: number, one = squat) => Array.from({ length: n }, () => one)
const GOOD = week([squat])
/** Each way to store a week in a plan that holds `stored`. */
const ways = {
  createCustomPlan: (days: PlanDay[]) =>
    createCustomPlan({ name: 'Mine', frequency_per_week: 1, days }, ID),
  changePlan: (days: PlanDay[], stored: PlanDay[]) =>
    changePlan(ID, { name: 'Mine', days: stored }, { name: 'New', days }),
}
const store = (way: keyof typeof ways, days: PlanDay[], stored = GOOD) => {
  h.plan = {
    id: ID,
    creator_id: 'user-1',
    name: 'Mine',
    structure: { days: stored },
    updated_at: 'v1',
  }
  h.writes = []
  return ways[way](days, stored)
}

beforeEach(() => {
  for (const level of ['error', 'info', 'warn', 'log'] as const)
    vi.spyOn(console, level).mockImplementation(() => {})
})

describe.each(Object.keys(ways) as (keyof typeof ways)[])('%s', (way) => {
  it.each([
    ['too many exercises', week(many(500))],
    ['negative sets', week([{ ...squat, sets: -5 }])],
    ['no sets at all', week([{ ...squat, sets: 0 }])],
    ['half a set', week([{ ...squat, sets: 2.5 }])],
    ['reps from 15 to 3', week([{ ...squat, reps_min: 15, reps_max: 3 }])],
    ['negative reps', week([{ ...squat, reps_min: -10 }])],
    ['endless reps', week([{ ...squat, reps_max: 1e9 }])],
    ['an impossible weight', week([{ ...squat, weight: 1e12 }])],
    ['an endless exercise name', week([{ ...squat, name: 'a'.repeat(201) }])],
    ['an endless day name', week([squat], 'a'.repeat(201))],
  ])('stores nothing with %s', async (_, days) => {
    expect(await store(way, days)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    expect(h.writes).toEqual([])
  })

  it.each([
    [
      'the most that a workout can hold',
      week(
        many(100, { name: 'a'.repeat(200), sets: 200, reps_min: 1, reps_max: 10_000, weight: 2000 })
      ),
    ],
    [
      'no numbers, and half a kilo',
      week([{ name: 'Plank' }, { ...squat, weight: 62.5 }]),
    ],
    [
      'the week the editor starts with',
      rowsToStructure(
        starterWeekRows().map((day) => ({
          ...day,
          exercises: day.exercises.map((ex) => ({ ...ex, name: 'Squat' })),
        })),
        'default'
      ).days as PlanDay[],
    ],
  ])('stores %s', async (_, days) => {
    expect(await store(way, days)).toMatchObject({ success: true })
    expect(h.writes).toHaveLength(1)
  })
})

describe('changePlan of a plan from before the limits', () => {
  const odd: PlanExercise = {
    name: 'b'.repeat(300),
    sets: -1,
    reps_min: 5,
    reps_max: 20_000,
    weight: 5000,
  }
  const old = week([...many(120), odd], 'c'.repeat(300))

  it('keeps what it had, with other things changed', async () => {
    const next = structuredClone(old)
    next[0]!.exercises[0]!.sets = 3
    next[0]!.exercises.at(-1)!.reps_min = 6
    next[0]!.exercises.splice(5, 2)
    expect(await store('changePlan', next, old)).toMatchObject({ success: true })
    expect(h.writes[0]).toMatchObject({ structure: { days: next } })
  })

  it('takes nothing else that is out of them', async () => {
    const next = structuredClone(old)
    next[0]!.exercises[0]!.sets = -2
    expect(await store('changePlan', next, old)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    expect(h.writes).toEqual([])
  })
})

it('says so when there are no days at all', async () => {
  expect(
    await createCustomPlan(
      { name: 'Mine', frequency_per_week: 1, days: undefined as never },
      ID
    )
  ).toEqual({
    success: false,
    error: 'VALIDATION_FAILED',
  })
})

it('cuts the texts around a plan, which are one line each', async () => {
  h.writes = []
  const long = `${'x'.repeat(999)}💪`
  const plan = { name: 'Mine', frequency_per_week: 1, days: GOOD, goal: long, experience_level: long }
  expect(await createCustomPlan({ ...plan, description: long }, ID)).toMatchObject({ success: true })
  // Never half an emoji: the database refuses that.
  expect(h.writes[0]).toMatchObject({
    description: 'x'.repeat(999),
    goal: 'x'.repeat(100),
    experience_level: 'x'.repeat(100),
  })
  expect(await createCustomPlan({ ...plan, description: 'Four days', goal: 'strength' }, ID)).toMatchObject({ success: true })
  expect(h.writes[1]).toMatchObject({ description: 'Four days', goal: 'strength' })
})
