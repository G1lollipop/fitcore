import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import { saveDietLog } from '../food-log'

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

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const item = {
  id: id(1),
  food_name: 'Rice',
  calories: 200,
  protein: 4,
  carbs: 45,
  fat: 1,
  logged_at: '2026-12-21T18:00:00Z',
}

beforeEach(() => {
  db.rows = []
  recompute.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the foods of a meal', () => {
  const rice = { name: 'Rice', calories: 200, protein: 4, carbs: 45, fat: 1, portion: 1 as const }
  const meal = { name: 'Rice', portion: 1 as const, foods: [rice] }

  it('are stored with it, and are not named for a food without', async () => {
    expect(await saveDietLog({ ...item, meal })).toMatchObject({ success: true, data: { meal } })
    await saveDietLog({ ...item, id: id(2) })
    await saveDietLog({ ...item, id: id(3), meal: null })
    expect(db.rows[0]!.meal).toEqual(meal)
    expect(db.rows.slice(1).some((row) => 'meal' in row)).toBe(false)
  })

  it('are refused when they are malformed, with nothing stored', async () => {
    const bad = { ...meal, foods: [{ ...rice, calories: -1 }] }
    expect(await saveDietLog({ ...item, meal: bad })).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    expect(db.rows).toEqual([])
  })
})

describe('saveDietLog sent twice with one id', () => {
  it('confirms the stored entry and refreshes the totals, without a second row', async () => {
    const first = await saveDietLog(item)
    expect(await saveDietLog(item)).toMatchObject({
      success: true,
      data: { id: id(1), logged_at: first.data!.logged_at },
    })
    expect(db.rows).toHaveLength(1)
    expect(recompute).toHaveBeenCalledTimes(2)
  })

  it('refuses other content, and an id that belongs to someone else', async () => {
    await saveDietLog(item)
    expect(await saveDietLog({ ...item, calories: 300 })).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    db.rows[0]!.user_id = 'user-2'
    expect(await saveDietLog(item)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
  })
})

describe('the day', () => {
  it('is today, at the time of the entry, unless one is given', async () => {
    await saveDietLog(item)
    expect(db.rows[0]).toMatchObject({ user_id: 'user-1', date: getTodayDate(), logged_at: item.logged_at })
    expect(recompute.mock.calls).toEqual([['user-1', getTodayDate()]])
  })

  it('is the one given, with a time on it, and its totals are added up', async () => {
    const { data } = await saveDietLog(item, '2026-07-01')
    expect(db.rows[0]).toMatchObject({ date: '2026-07-01', logged_at: data!.logged_at })
    expect(toLocalDateStr(new Date(data!.logged_at))).toBe('2026-07-01')
    expect(recompute.mock.calls).toEqual([['user-1', '2026-07-01']])
  })
})

describe('what is stored', () => {
  const typed = { ...item, food_name: '  Rice ', calories: 95.5, protein: 3.4, carbs: 0.2, fat: 0 }
  const clean = { food_name: 'Rice', calories: 96, protein: 3, carbs: 0, fat: 0 }

  it('has the name trimmed and whole numbers, and the page gets the same', async () => {
    expect(await saveDietLog(typed)).toMatchObject({ success: true, data: clean })
    expect(db.rows[0]).toMatchObject(clean)
    // Sent again after a lost answer, it is still the same entry.
    expect(await saveDietLog(typed)).toMatchObject({ success: true, data: clean })
    expect(db.rows).toHaveLength(1)
  })

  it('never has an id that is not one', async () => {
    expect(await saveDietLog({ ...item, id: 'not-even-a-uuid' })).toEqual({
      success: false,
      error: 'VALIDATION_FAILED',
    })
    expect(db.rows).toEqual([])
  })
})
