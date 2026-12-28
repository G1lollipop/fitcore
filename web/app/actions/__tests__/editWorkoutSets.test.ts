import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Call = { table: string; op: string; value?: unknown; filters: Row }

const db = vi.hoisted(() => ({
  log: null as Row | null,
  closed: false,
  /** Whether the edit may take its revision. */
  taken: true,
  /** Whether it still has it when the sets are written. */
  kept: true,
  weight: 78 as number | null,
  /** Makes one write fail, as `table op`. */
  fail: '',
  calls: [] as Call[],
  rpc: vi.fn(),
  auth: vi.fn(),
}))

vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: db.auth,
  getUserIdOrNull: async () => 'user-1',
}))
vi.mock('@/lib/supabaseClient', () => {
  const query = (table: string) => {
    const call: Call = { table, op: 'select', filters: {} }
    const answer = () => {
      db.calls.push(call)
      if (db.fail === `${table} ${call.op}`) return { data: null, error: { message: 'down' } }
      if (table === 'user_settings') return { data: { weight: db.weight }, error: null }
      if (table === 'training_session_closures') return { data: db.closed ? {} : null, error: null }
      if (call.op === 'update' && 'or' in call.filters) return { data: db.taken ? [{ id: 'w' }] : [], error: null }
      if (call.op === 'update' && call.filters.session_revision)
        return { data: db.kept ? [{ id: 'w' }] : [], error: null }
      return { data: call.op === 'select' ? db.log : null, error: null }
    }
    const builder = {
      select: () => builder,
      upsert: (value: unknown) => (Object.assign(call, { op: 'upsert', value }), builder),
      update: (value: unknown) => (Object.assign(call, { op: 'update', value }), builder),
      delete: () => (Object.assign(call, { op: 'delete' }), builder),
      eq: (key: string, value: unknown) => ((call.filters[key] = value), builder),
      in: (key: string, value: unknown) => ((call.filters[key] = value), builder),
      is: (key: string, value: unknown) => ((call.filters[key] = value), builder),
      or: (value: string) => ((call.filters.or = value), builder),
      maybeSingle: async () => answer(),
      then: (done: (value: unknown) => unknown) => Promise.resolve(answer()).then(done),
    }
    return builder
  }
  return { supabase: { from: query, rpc: db.rpc } }
})

import { editWorkoutSets, getWorkoutToEdit, type EditWorkoutSetsInput } from '../editWorkoutSets'

const id = '2b1d6f0e-3c4a-4b5d-9e8f-7a6b5c4d3e2f'
const stored = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `set-${i}`, logged_at: '2026-12-23T18:00:00Z' }))
const log = (change: Row = {}) => ({
  date: '2026-12-23',
  logged_at: '2026-12-23T18:00:00Z',
  workout_name: 'Push',
  sets: 3,
  duration_minutes: 48,
  calories_burned: 114,
  plan_id: null,
  session_revision: 7,
  workout_set_logs: stored(3),
  ...change,
})
const set = (weightKg: number | null, reps: number | null) => ({ weightKg, reps })
const input = (change: Partial<EditWorkoutSetsInput> = {}): EditWorkoutSetsInput => ({
  workoutLogId: id,
  revision: 1_000_008,
  exercises: [
    { name: 'Bench Press', sets: [set(72.5, 8), set(70, 8)] },
    { name: 'Dips', sets: [set(null, 12)] },
  ],
  ...change,
})
const writes = () => db.calls.filter((call) => call.op !== 'select')

beforeEach(() => {
  Object.assign(db, { log: log(), closed: false, taken: true, kept: true, weight: 78, fail: '', calls: [] })
  db.auth.mockReset().mockResolvedValue({ ok: true, userId: 'user-1' })
  db.rpc.mockReset().mockResolvedValue({ data: { status: 'saved' }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a workout saved from Training', () => {
  it('is replaced under its own id, in one transaction, with its day, name and duration', async () => {
    expect(await editWorkoutSets(input())).toEqual({
      success: true,
      data: { id, sets: 3, calories_burned: 114, session_revision: 1_000_008 },
    })
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith(
      'finish_training_session',
      expect.objectContaining({
        p_user_id: 'user-1',
        p_request_id: id,
        p_revision: 1_000_008,
        p_date: '2026-12-23',
        p_workout_name: 'Push',
        p_duration_minutes: 48,
        p_sets: [
          { exercise_name: 'Bench Press', set_number: 1, weight_kg: 72.5, reps: 8 },
          { exercise_name: 'Bench Press', set_number: 2, weight_kg: 70, reps: 8 },
          { exercise_name: 'Dips', set_number: 1, weight_kg: null, reps: 12 },
        ],
      })
    )
    expect(writes()).toEqual([])
    expect(db.calls[0]!.filters).toEqual({ id, user_id: 'user-1' })
  })

  it.each(['stale', 'conflict'])('is left alone when the answer is %s', async (status) => {
    db.rpc.mockResolvedValue({ data: { status }, error: null })
    expect(await editWorkoutSets(input())).toEqual({ success: false, error: 'SAVE_CONFLICT' })
    expect(writes()).toEqual([])
  })
})

it('gives a workout from before revisions one, so that it is saved in one transaction too', async () => {
  db.log = log({ session_revision: null })
  expect(await editWorkoutSets(input({ revision: 1_000_001 }))).toMatchObject({ success: true })
  expect(writes()).toEqual([
    {
      table: 'workout_logs',
      op: 'update',
      value: { session_revision: 0 },
      filters: { id, user_id: 'user-1', session_revision: null },
    },
  ])
  expect(db.rpc).toHaveBeenCalledWith('finish_training_session', expect.objectContaining({ p_revision: 1_000_001 }))
})

describe('a workout that was edited in Record', () => {
  it('writes over its own rows, adds what is new', async () => {
    db.closed = true
    db.log = log({ workout_set_logs: stored(2), sets: 2 })
    expect(await editWorkoutSets(input())).toMatchObject({
      success: true,
      data: { sets: 3, session_revision: 1_000_008 },
    })

    const [take, rows, row] = writes()
    expect(writes()).toHaveLength(3)
    expect(take).toMatchObject({
      table: 'workout_logs',
      op: 'update',
      value: { session_revision: 1_000_008 },
      filters: { id, user_id: 'user-1', or: expect.stringContaining('session_revision.lt.1000008') },
    })
    expect(rows).toMatchObject({ table: 'workout_set_logs', op: 'upsert' })
    const values = rows!.value as Row[]
    expect(values.map((value) => value.id)).toEqual(['set-0', 'set-1', expect.stringMatching(/^[\da-f-]{36}$/)])
    expect(values.every((value) => value.workout_log_id === id)).toBe(true)
    // Their order is told by the time.
    expect(new Set(values.map((value) => value.logged_at)).size).toBe(3)
    expect(row).toMatchObject({ table: 'workout_logs', op: 'update', filters: { id, user_id: 'user-1' } })
    expect((row!.value as Row).sets).toBe(3)
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('recompute_daily_stats', {
      p_user_id: 'user-1',
      p_date: '2026-12-23',
    })
  })

  it('leaves the sets alone when another edit was stored first', async () => {
    db.closed = true
    db.taken = false
    expect(await editWorkoutSets(input())).toEqual({ success: false, error: 'SAVE_CONFLICT' })
    expect(writes()).toHaveLength(1)
  })

  it('stops, and says so, when a newer edit takes the revision while the sets are written', async () => {
    db.closed = true
    db.kept = false
    db.log = log({ workout_set_logs: stored(5), sets: 5 })
    expect(await editWorkoutSets(input())).toEqual({ success: false, error: 'SAVE_CONFLICT' })
    // The number of sets is written only under this edit's own revision, and nothing is removed.
    expect(writes().map((call) => `${call.table} ${call.op}`)).toEqual([
      'workout_logs update',
      'workout_set_logs upsert',
      'workout_logs update',
    ])
    expect(writes()[2]!.filters.session_revision).toBe(1_000_008)
  })

  it('writes the same rows when it is repeated while the first save still runs', async () => {
    db.closed = true
    const rowsWritten = () =>
      writes()
        .filter((call) => call.op === 'upsert')
        .map((call) => (call.value as Row[]).map((row) => row.id))
    // Both read two sets, before either has added the third.
    db.log = log({ workout_set_logs: stored(2), sets: 2 })
    await Promise.all([editWorkoutSets(input()), editWorkoutSets(input())])
    const [first, second] = rowsWritten()
    expect(new Set(first).size).toBe(3)
    expect(second).toEqual(first)

    // The rows come in any order. One more set, over a row that was added before.
    db.calls = []
    db.log = log({ workout_set_logs: [first![2], first![0]].map((rowId) => ({ id: rowId })), sets: 2 })
    await editWorkoutSets(input())
    db.log = log({ workout_set_logs: [first![0], first![2]].map((rowId) => ({ id: rowId })), sets: 2 })
    await editWorkoutSets(input())
    const [third, fourth] = rowsWritten()
    expect(new Set(third).size).toBe(3)
    expect(fourth).toEqual(third)
  })

  it('removes the rows that are left over, and only of this workout', async () => {
    db.closed = true
    db.log = log({ workout_set_logs: stored(5), sets: 5 })
    await editWorkoutSets(input())
    expect(writes()[3]).toMatchObject({
      table: 'workout_set_logs',
      op: 'delete',
      filters: { workout_log_id: id, id: ['set-3', 'set-4'] },
    })
  })

  it.each(['workout_logs update', 'workout_set_logs upsert', 'workout_set_logs delete'])(
    'does not call it saved when "%s" fails',
    async (step) => {
      db.closed = true
      db.fail = step
      db.log = log({ workout_set_logs: stored(5), sets: 5 })
      expect(await editWorkoutSets(input())).toEqual({ success: false, error: 'DB_UPDATE_FAILED' })
      expect(`${writes().at(-1)!.table} ${writes().at(-1)!.op}`).toBe(step)
    }
  )
})

describe('its calories', () => {
  const caloriesAfter = async (change: Row) => {
    db.log = log(change)
    const result = await editWorkoutSets(input())
    return result.success && result.data.calories_burned
  }
  it('follow the number of sets when they are the estimate of the app', async () => {
    // One set accounts for 15 minutes, three for 25: 3.5 MET x 78 kg.
    expect(await caloriesAfter({ sets: 1, calories_burned: 68 })).toBe(114)
  })
  it('stay when they were typed, or when the sets are as many as before', async () => {
    expect(await caloriesAfter({ sets: 1, calories_burned: 300 })).toBe(300)
    expect(await caloriesAfter({ sets: 3, calories_burned: 114 })).toBe(114)
  })
})

it.each([
  ['no exercise', { exercises: [] }],
  ['an exercise without sets', { exercises: [{ name: 'Dips', sets: [] }] }],
  ['a set without numbers', { exercises: [{ name: 'Dips', sets: [set(null, null)] }] }],
  ['no name', { exercises: [{ name: ' ', sets: [set(1, 1)] }] }],
  ['an impossible weight', { exercises: [{ name: 'Dips', sets: [set(5000, 1)] }] }],
])('refuses %s before anything is read', async (_, change) => {
  expect(await editWorkoutSets(input(change))).toEqual({ success: false, error: 'VALIDATION_FAILED' })
  expect(db.calls).toEqual([])
})

it("says that a workout is gone, or is somebody else's", async () => {
  db.log = null
  expect(await editWorkoutSets(input())).toEqual({ success: false, error: 'ORIGINAL_RECORD_GONE' })
  expect(db.rpc).not.toHaveBeenCalled()
})

it('reads the sets in the order they were done', async () => {
  const row = (exercise_name: string, set_number: number, ms: number) => ({
    exercise_name,
    set_number,
    weight_kg: 10,
    reps: set_number,
    logged_at: new Date(ms).toISOString(),
  })
  db.log = { session_revision: 7, workout_set_logs: [row('Dips', 1, 3), row('Bench', 2, 2), row('Bench', 1, 1)] }
  const read = await getWorkoutToEdit(id)
  expect(read?.revision).toBe(7)
  expect(read?.sets.map((one) => `${one.exercise_name} ${one.reps}`)).toEqual(['Bench 1', 'Bench 2', 'Dips 1'])
})
