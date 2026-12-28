import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkoutLog } from '../workout-log'

const { db, recompute } = vi.hoisted(() => ({
  db: { rows: [] as Record<string, unknown>[] },
  recompute: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: async () => ({ ok: true, userId: 'user-1' }) }))
vi.mock('@/lib/stats/recompute-daily-stats', () => ({ recomputeDailyStats: recompute }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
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
const run = { workout_name: 'Run', sets: null, duration_minutes: 30, calories_burned: 280 }

beforeEach(() => {
  db.rows = []
  recompute.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('createWorkoutLog', () => {
  it('stores one entry when the same form is sent twice, and confirms it both times', async () => {
    const first = await createWorkoutLog(id, run, '2026-07-01')
    const second = await createWorkoutLog(id, run, '2026-07-01')
    expect(first).toMatchObject({ success: true, data: { id, ...run } })
    expect(second).toMatchObject({ success: true, data: { id, logged_at: first.data!.logged_at } })
    expect(db.rows).toHaveLength(1)
    expect(recompute).toHaveBeenLastCalledWith('user-1', '2026-07-01')
  })

  it('refuses other content, and an id that belongs to someone else', async () => {
    await createWorkoutLog(id, run)
    expect(await createWorkoutLog(id, { ...run, sets: 3 })).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    db.rows[0]!.user_id = 'user-2'
    expect(await createWorkoutLog(id, run)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    expect(db.rows).toHaveLength(1)
  })

  it('refuses an id that is not a UUID', async () => {
    expect(await createWorkoutLog('w-1', run)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    expect(db.rows).toHaveLength(0)
  })
})
