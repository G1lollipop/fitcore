import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkoutLog, updateWorkoutLog } from '../workout-log'
import { saveDietLog, updateDietLog } from '../food-log'

type Row = Record<string, unknown>
const { db, recompute } = vi.hoisted(() => ({
  db: { rows: [] as Record<string, unknown>[] },
  recompute: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: async () => ({ ok: true, userId: 'user-1' }) }))
vi.mock('@/lib/stats/recompute-daily-stats', () => ({ recomputeDailyStats: recompute }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      let rows = db.rows
      let change: Row | undefined
      const query = {
        insert: async (row: Row) => {
          if (db.rows.some((r) => r.id === row.id)) return { error: { code: '23505', message: 'duplicate' } }
          db.rows.push(row)
          return { error: null }
        },
        update: (row: Row) => ((change = row), query),
        select: () => query,
        eq: (column: string, value: unknown) => ((rows = rows.filter((r) => r[column] === value)), query),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (done: (result: unknown) => unknown) => {
          if (change) for (const row of rows) Object.assign(row, change)
          return Promise.resolve({ data: rows, error: null }).then(done)
        },
      }
      return query
    },
  },
}))

const id = '3f0c6a52-9d3e-4c1b-8a77-0b6f0f3f1a11'
const meal = { food_name: 'Rice', calories: 200, protein: 4, carbs: 45, fat: 1 }
const run = { workout_name: 'Run', sets: null, duration_minutes: 30, calories_burned: 280 }
const logged_at = '2026-07-08T02:00:12.345Z' // 9 pm on the 7th
const move = { from: '2026-07-07', date: '2026-07-06', time: '12:30' }

beforeEach(() => {
  recompute.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe.each([
  {
    kind: 'food',
    values: meal as Row,
    update: (m?: typeof move) => updateDietLog(id, { ...meal, id, logged_at }, m),
    create: (date: string, time: string) => saveDietLog({ ...meal, id, logged_at }, date, time),
  },
  {
    kind: 'workout',
    values: { ...run, session_revision: 4 } as Row,
    update: (m?: typeof move) => updateWorkoutLog(id, run, m),
    create: (date: string, time: string) => createWorkoutLog(id, run, date, time),
  },
])('the day and time of a $kind', ({ values, update, create }) => {
  const days = () => recompute.mock.calls.map(([user, day]) => `${user} ${day}`).sort()
  beforeEach(() => {
    db.rows = [{ ...values, id, user_id: 'user-1', date: '2026-07-07', logged_at }]
  })

  it('moves the row itself and adds up both days', async () => {
    expect(await update(move)).toEqual({ success: true })
    expect(db.rows).toEqual([
      { ...values, id, user_id: 'user-1', date: '2026-07-06', logged_at: '2026-07-06T17:30:00.000Z' },
    ])
    expect(days()).toEqual(['user-1 2026-07-06', 'user-1 2026-07-07'])
  })

  it('adds up the old day again when a move whose answer was lost is repeated', async () => {
    await update(move)
    recompute.mockReset()
    expect(await update(move)).toEqual({ success: true })
    expect(days()).toEqual(['user-1 2026-07-06', 'user-1 2026-07-07'])
  })

  it('adds up the day the row was really on when the page did not know it', async () => {
    db.rows[0]!.date = '2026-07-05'
    await update(move)
    expect(days()).toEqual(['user-1 2026-07-05', 'user-1 2026-07-06', 'user-1 2026-07-07'])
  })

  it('leaves the stored time alone, to the millisecond, without a move', async () => {
    expect(await update()).toEqual({ success: true })
    expect(db.rows[0]).toMatchObject({ date: '2026-07-07', logged_at })
    expect(days()).toEqual(['user-1 2026-07-07'])
  })

  it("refuses the future, and another user's entry", async () => {
    expect(await update({ ...move, date: '2999-01-01' })).toEqual({ success: false, error: 'LOG_TIME_FUTURE' })
    db.rows[0]!.user_id = 'user-2'
    const before = structuredClone(db.rows)
    expect(await update(move)).toEqual({ success: false, error: 'ORIGINAL_RECORD_GONE' })
    expect(await update()).toEqual({ success: false, error: 'ORIGINAL_RECORD_GONE' })
    expect(db.rows).toEqual(before)
    expect(recompute).not.toHaveBeenCalled()
  })

  it('stores a new one at the chosen time, and refuses the same id with another time', async () => {
    db.rows = []
    expect(await create('2026-07-06', '08:15')).toMatchObject({
      success: true,
      data: { logged_at: '2026-07-06T13:15:00.000Z' },
    })
    expect(db.rows[0]).toMatchObject({ date: '2026-07-06', logged_at: '2026-07-06T13:15:00.000Z' })
    expect(await create('2026-07-06', '08:15')).toMatchObject({ success: true })
    // The form then updates the stored entry instead of losing the new time.
    expect(await create('2026-07-06', '09:00')).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    expect(await create('2999-01-01', '09:00')).toEqual({ success: false, error: 'LOG_TIME_FUTURE' })
    expect(db.rows).toHaveLength(1)
  })
})

it('stores a corrected food with its name trimmed and whole numbers', async () => {
  db.rows = [{ ...meal, id, user_id: 'user-1', date: '2026-07-07', logged_at }]
  const next = { id, logged_at, food_name: ' Brown rice ', calories: 210.5, protein: 4.4, carbs: 45, fat: 1 }
  expect(await updateDietLog(id, next)).toEqual({ success: true })
  expect(db.rows[0]).toMatchObject({ food_name: 'Brown rice', calories: 211, protein: 4, carbs: 45, fat: 1 })
})
