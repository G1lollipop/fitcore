import { beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreDietLog } from '../food-log'
import { restoreWorkoutLog } from '../workout-log'

const { db, recompute } = vi.hoisted(() => ({
  db: { rows: [] as Record<string, unknown>[], error: null as { code: string; message: string } | null },
  recompute: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: async () => ({ ok: true, userId: 'user-1' }) }))
vi.mock('@/lib/stats/recompute-daily-stats', () => ({ recomputeDailyStats: recompute }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        if (db.error) return { error: db.error }
        if (db.rows.some((r) => r.id === row.id)) return { error: { code: '23505', message: 'duplicate key' } }
        db.rows.push(row)
        return { error: null }
      },
      select: () => {
        let rows = db.rows
        const query = {
          eq: (column: string, value: unknown) => {
            rows = rows.filter((r) => r[column] === value)
            return query
          },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        }
        return query
      },
    }),
  },
}))

const id = '3f0c6a52-9d3e-4c1b-8a77-0b6f0f3f1a11'
const logged_at = '2026-07-01T12:34:56.789012+00:00'
const day = '2026-07-01'

beforeEach(() => {
  db.rows = []
  db.error = null
  recompute.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const meal = {
  name: 'Soup',
  portion: 0.5,
  foods: [{ name: 'Soup', amount: '1 bowl', calories: 600, protein: 18, carbs: 80, fat: 22, portion: 1 }],
}
const soup = { id, food_name: 'Soup', calories: 300, protein: 9, carbs: 40, fat: 11, logged_at }

describe('a deleted meal', () => {
  it('comes back with its foods', async () => {
    const back = { ...soup, meal } as Parameters<typeof restoreDietLog>[0]
    expect(await restoreDietLog(back, day, 'user-1')).toEqual({ success: true, data: back })
    expect(db.rows).toMatchObject([{ meal }])
  })

  it('comes back without foods the database would refuse', async () => {
    const back = { ...soup, meal: { ...meal, foods: [] } } as unknown as Parameters<typeof restoreDietLog>[0]
    expect(await restoreDietLog(back, day, 'user-1')).toMatchObject({ success: true })
    expect(db.rows).toMatchObject([{ ...soup, meal: null }])
  })
})

describe.each([
  [
    'restoreDietLog',
    restoreDietLog,
    'food_name',
    { id, food_name: ' Soup ', calories: 300, protein: 9, carbs: 40, fat: 11, logged_at },
  ],
  [
    'restoreWorkoutLog',
    restoreWorkoutLog,
    'workout_name',
    { id, workout_name: ' Run ', sets: null, duration_minutes: 30, calories_burned: 280, logged_at },
  ],
])('%s', (_, action, nameField, log) => {
  const send = action as (
    log: unknown,
    date: string,
    expectedUserId: string
  ) => Promise<{ success: boolean; data?: unknown; error?: string }>
  const restore = (entry: unknown, date: string) => send(entry, date, 'user-1')

  it('stores the entry exactly as it was, for the signed-in user, once', async () => {
    const forged = { ...log, user_id: 'user-2', session_revision: 4, pending: true }
    expect(await restore(forged, day)).toEqual({ success: true, data: log })
    expect(db.rows).toEqual([{ ...log, date: day, user_id: 'user-1' }])
    expect(await restore(log, day)).toMatchObject({ success: true, data: log })
    expect(db.rows).toHaveLength(1)
    expect(recompute).toHaveBeenLastCalledWith('user-1', day)
  })

  it('takes a name longer than the form allows, since it was stored before', async () => {
    expect(await restore({ ...log, [nameField]: 'x'.repeat(500) }, day)).toMatchObject({ success: true })
  })

  it("refuses an id that is another user's, and what the columns cannot hold", async () => {
    await restore(log, day)
    db.rows[0]!.user_id = 'user-2'
    expect(await restore(log, day)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    for (const bad of [{ id: 'x' }, { logged_at: 'noon' }, { [nameField]: 3 }]) {
      expect(await restore({ ...log, ...bad }, day)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    }
    expect(await restore(log, 'today')).toEqual({ success: false, error: 'VALIDATION_FAILED' })
  })

  it('refuses an Undo by anyone but the user who deleted it', async () => {
    expect(await send(log, day, 'user-2')).toEqual({ success: false, error: 'DIFFERENT_USER' })
    expect(await send(log, day, undefined as never)).toEqual({ success: false, error: 'DIFFERENT_USER' })
    expect(db.rows).toEqual([])
    expect(recompute).not.toHaveBeenCalled()
  })

  it('says so when the database refuses', async () => {
    db.error = { code: '08006', message: 'down' }
    expect(await restore(log, day)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    expect(recompute).not.toHaveBeenCalled()
  })
})
