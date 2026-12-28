import { beforeEach, describe, expect, it, vi } from 'vitest'

interface SetRow {
  exercise_name: string
  set_number: number
  weight_kg: number | null
  reps: number | null
}
interface WorkoutRow {
  id: string
  user_id: string
  date: string
  logged_at: string
  workout_set_logs: SetRow[]
}

const mocks = vi.hoisted(() => ({
  userId: vi.fn(),
  rows: [] as unknown[],
  food: [] as { user_id: string; date: string }[],
  failFood: false,
  requests: [] as URL[],
  fail: false,
}))
vi.mock('@/lib/auth/require-user', () => ({ getUserIdOrNull: mocks.userId }))
// The real client over a stand-in for the database API, so these tests run
// against the request that is really sent. It ignores row level security, as
// the service role does: only the request itself can keep users apart.
vi.mock('@/lib/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const like = (pattern: string) => new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i')
  const matches = (row: { user_id: string; date: string }, params: URLSearchParams) =>
    params.getAll('date').every((test) => {
      const [op, value] = test.split('.') as [string, string]
      return op === 'gte' ? row.date >= value : op === 'lt' ? row.date < value : row.date <= value
    }) &&
    (!params.has('user_id') || params.get('user_id') === `eq.${row.user_id}`)
  const answer = (url: URL) => {
    const params = url.searchParams
    if (url.pathname.endsWith('/food_logs')) return mocks.food.filter((row) => matches(row, params))
    let rows = (mocks.rows as WorkoutRow[]).filter((row) => matches(row, params))
    for (const column of ['id', 'user_id'] as const) {
      const [op, value] = params.get(column)?.split('.') ?? []
      if (op === 'eq') rows = rows.filter((row) => row[column] === value)
      if (op === 'neq') rows = rows.filter((row) => row[column] !== value)
    }
    const names = params.get('workout_set_logs.or')?.slice(1, -1).split(',')
    if (names) {
      const patterns = names.map((part) => like(part.replace('exercise_name.ilike.', '')))
      rows = rows
        .map((row) => ({
          ...row,
          workout_set_logs: row.workout_set_logs.filter((set) =>
            patterns.some((pattern) => pattern.test(set.exercise_name))
          ),
        }))
        .filter((row) => row.workout_set_logs.length > 0)
    }
    return rows.slice(0, Number(params.get('limit') ?? rows.length))
  }
  return {
    supabase: createClient('http://db.test', 'key', {
      global: {
        fetch: async (input: RequestInfo | URL) => {
          const url = new URL(String(input))
          mocks.requests.push(url)
          return mocks.fail || (mocks.failFood && url.pathname.endsWith('/food_logs'))
            ? Response.json({ message: 'down' }, { status: 400 })
            : Response.json(answer(url))
        },
      },
    }),
  }
})

import { getExerciseHistory, getProgress, getWorkoutSets } from '../training-history'

const SESSION = '00000000-0000-4000-8000-000000000001'
const MINE = '00000000-0000-4000-8000-000000000002'
const THEIRS = '00000000-0000-4000-8000-000000000003'

const set = (exercise_name: string, weight_kg: number, reps: number, set_number = 1): SetRow => ({
  exercise_name,
  set_number,
  weight_kg,
  reps,
})
const workout = (id: string, user_id: string, date: string, sets: SetRow[]): WorkoutRow => ({
  id,
  user_id,
  date,
  logged_at: `${date}T18:00:00Z`,
  workout_set_logs: sets,
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.userId.mockResolvedValue('user-1')
  mocks.requests = []
  mocks.fail = false
  mocks.failFood = false
  mocks.food = []
  mocks.rows = [
    workout(MINE, 'user-1', '2026-12-15', [
      set('Bench Press 4 sets 6-8 reps 70kg', 70, 8),
      set('Bench Press Close Grip', 50, 12),
    ]),
    workout(THEIRS, 'user-2', '2026-12-20', [set('Bench Press', 200, 20)]),
  ]
})

describe('getExerciseHistory', () => {
  it("finds the user's own sets, also under an old long name, and never another user's", async () => {
    expect(await getExerciseHistory(['Bench Press', 'Squat'], SESSION)).toEqual([
      {
        key: 'bench press',
        lastDate: '2026-12-15',
        lastSets: [{ weightKg: 70, reps: 8 }],
        bests: [{ weightKg: 70, reps: 8 }],
      },
    ])
  })

  it('does not count the workout in progress as an earlier one', async () => {
    expect(await getExerciseHistory(['Bench Press'], MINE)).toEqual([])
  })

  it('cannot be steered by a name', async () => {
    const hostile = 'x),user_id.neq.(user-1",\\*'
    expect(await getExerciseHistory([hostile, 'Übung 腕'], SESSION)).toEqual([])
    const url = mocks.requests[0]!
    expect(url.searchParams.get('user_id')).toBe('eq.user-1')
    expect(url.searchParams.get('workout_set_logs.or')).toMatch(/^\((exercise_name\.ilike\.[a-z0-9%]+,?)+\)$/)
  })

  it('claims no bests when there may be more workouts than one read brings', async () => {
    mocks.rows = Array.from({ length: 1001 }, (_, i) =>
      workout(`w-${i}`, 'user-1', '2026-12-15', [set('Squat', 100, 5)])
    )
    const [squat] = (await getExerciseHistory(['Squat'], SESSION))!
    expect(squat!.lastSets).toHaveLength(1)
    expect(squat!.bests).toBeNull()
  })

  it('answers null, not "never done", when it cannot read', async () => {
    mocks.fail = true
    expect(await getExerciseHistory(['Bench Press'], SESSION)).toBeNull()
    mocks.fail = false
    mocks.userId.mockResolvedValue(null)
    expect(await getExerciseHistory(['Bench Press'], SESSION)).toBeNull()
  })
})

describe('getWorkoutSets', () => {
  it("lists the sets of the user's own workout", async () => {
    expect(await getWorkoutSets(MINE)).toHaveLength(2)
  })

  it("never returns another user's sets", async () => {
    expect(await getWorkoutSets(THEIRS)).toBeNull()
  })

  it('tells a workout without sets from one that could not be read', async () => {
    mocks.rows = [workout(MINE, 'user-1', '2026-12-15', [])]
    expect(await getWorkoutSets(MINE)).toEqual([])
    mocks.fail = true
    expect(await getWorkoutSets(MINE)).toBeNull()
    expect(await getWorkoutSets('not-an-id')).toBeNull()
  })
})

describe('getProgress', () => {
  const TODAY = '2026-12-22'
  beforeEach(() => {
    mocks.rows = [
      workout('a', 'user-1', '2026-12-08', [set('Squat', 70, 5), set('Row', 50, 8)]),
      workout('b', 'user-1', '2026-12-15', [set('Squat', 75, 5)]),
      // Typed in by hand, so it has no sets.
      workout('c', 'user-1', '2026-12-17', []),
      workout('d', 'user-2', '2026-12-16', [set('Squat', 200, 5), set('Row', 200, 5)]),
      // Before the twelve weeks.
      workout('e', 'user-1', '2026-09-29', [set('Row', 40, 5)]),
    ]
    mocks.food = [
      { user_id: 'user-1', date: '2026-12-14' },
      { user_id: 'user-1', date: '2026-12-15' },
      { user_id: 'user-2', date: '2026-12-18' },
    ]
  })

  it("sums up the user's own week and lines, and never another user's", async () => {
    expect(await getProgress(TODAY)).toEqual({
      recap: {
        start: '2026-12-14',
        end: '2026-12-20',
        loggedDays: 3,
        workouts: 2,
        gain: { name: 'Squat', unit: 'kg', from: 70, to: 75 },
        hasEarlier: true,
      },
      strength: [
        {
          key: 'squat',
          name: 'Squat',
          unit: 'kg',
          points: [
            { date: '2026-12-08', value: 70 },
            { date: '2026-12-15', value: 75 },
          ],
        },
      ],
    })
  })

  it('makes two requests, both scoped to the user, and reaches sets only through workouts', async () => {
    await getProgress(TODAY)
    expect(mocks.requests.map((url) => url.pathname)).toEqual(['/rest/v1/workout_logs', '/rest/v1/food_logs'])
    for (const url of mocks.requests) expect(url.searchParams.get('user_id')).toBe('eq.user-1')
  })

  it('tells a new user from one who skipped a week, by their own entries only', async () => {
    mocks.rows = [workout('d', 'user-2', '2026-12-08', [])]
    mocks.food = [
      { user_id: 'user-1', date: '2026-12-21' },
      { user_id: 'user-2', date: '2026-12-01' },
    ]
    expect((await getProgress(TODAY))!.recap).toMatchObject({ loggedDays: 0, hasEarlier: false })
    expect(mocks.requests).toHaveLength(4)
    for (const url of mocks.requests) expect(url.searchParams.get('user_id')).toBe('eq.user-1')

    // Longer ago than the strength lines reach.
    mocks.food.push({ user_id: 'user-1', date: '2026-03-01' })
    expect((await getProgress(TODAY))!.recap.hasEarlier).toBe(true)
    mocks.food.pop()
    mocks.rows = [workout('f', 'user-1', '2026-03-01', [])]
    expect((await getProgress(TODAY))!.recap.hasEarlier).toBe(true)
  })

  it('answers null when any part of it cannot be read', async () => {
    mocks.failFood = true
    expect(await getProgress(TODAY)).toBeNull()
    mocks.failFood = false
    mocks.fail = true
    expect(await getProgress(TODAY)).toBeNull()
    mocks.fail = false
    mocks.requests = []
    expect(await getProgress('yesterday')).toBeNull()
    mocks.userId.mockResolvedValue(null)
    expect(await getProgress(TODAY)).toBeNull()
    expect(mocks.requests).toHaveLength(0)
  })
})
