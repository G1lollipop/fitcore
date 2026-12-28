// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteDietLog, updateDietLog } from '../food-log'
import { deleteWorkoutLog, updateWorkoutLog } from '../workout-log'

type Row = Record<string, unknown>
type Failing = 'select' | 'update' | 'delete' | null
const { db, recompute } = vi.hoisted(() => ({
  db: { tables: {} as Record<string, Record<string, unknown>[]>, failing: null as string | null },
  recompute: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: async () => ({ ok: true, userId: 'user-1' }) }))
vi.mock('@/lib/stats/recompute-daily-stats', () => ({ recomputeDailyStats: recompute }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    /** Answers with the columns asked for, and an error for one the table does not have. */
    from: (table: string) => {
      const filters: [string, unknown][] = []
      let kind = 'select'
      let change: Row = {}
      let columns: string[] = []
      const run = async () => {
        if (db.failing === kind) return { data: null, error: { code: '08006', message: 'down' } }
        const rows = db.tables[table]!.filter((r) => filters.every(([k, v]) => r[k] === v))
        if (kind === 'delete') db.tables[table] = db.tables[table]!.filter((r) => !rows.includes(r))
        if (kind === 'update') for (const row of rows) Object.assign(row, change)
        const missing = rows[0] && columns.find((c) => !(c in rows[0]!))
        if (missing) return { data: null, error: { code: '42703', message: `no column ${missing}` } }
        return { data: rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]]))), error: null }
      }
      const query = {
        select: (list: string) => ((columns = list.split(',').map((c) => c.trim().replace('(id)', ''))), query),
        update: (values: Row) => ((kind = 'update'), (change = values), query),
        delete: () => ((kind = 'delete'), query),
        eq: (column: string, value: unknown) => (filters.push([column, value]), query),
        limit: () => query,
        maybeSingle: async () => {
          const { data, error } = await run()
          return { data: data?.[0] ?? null, error }
        },
        then: (done: (result: unknown) => unknown) => run().then(done),
      }
      return query
    },
  },
}))

const id = '3f0c6a52-9d3e-4c1b-8a77-0b6f0f3f1a11'
const logged_at = '2026-07-01T12:34:56.789012+00:00'
const day = '2026-07-01'
const meal = {
  name: 'Soup',
  portion: 1,
  foods: [{ name: 'Soup', calories: 300, protein: 9, carbs: 40, fat: 11, portion: 1 }],
}
const soup = { id, food_name: 'Soup', calories: 300, protein: 9, carbs: 40, fat: 11, logged_at, meal }
const run = { id, workout_name: 'Run', sets: null, duration_minutes: 30, calories_burned: 280, logged_at }
const inDb = { plan_id: null, session_revision: null, workout_set_logs: [] }
const owned = { user_id: 'user-1', date: day }
const other = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  db.tables = {
    food_logs: [
      { ...soup, ...owned },
      { ...soup, ...owned, id: other },
    ],
    workout_logs: [
      { ...run, ...inDb, ...owned },
      { ...run, ...inDb, ...owned, id: other },
    ],
  }
  db.failing = null
  recompute.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
const fail = (kind: Failing) => (db.failing = kind)

describe.each([
  {
    kind: 'food',
    table: 'food_logs',
    entry: soup as Row,
    remove: () => deleteDietLog(id),
    nothing: () => deleteDietLog(''),
  },
  {
    kind: 'workout',
    table: 'workout_logs',
    entry: run as Row,
    remove: () => deleteWorkoutLog(id),
    nothing: () => deleteWorkoutLog(''),
  },
])('deleting a $kind', ({ table, entry, remove, nothing }) => {
  it('takes that row alone, answers with it and its day, and adds that day up again', async () => {
    expect(await remove()).toEqual({ success: true, data: entry, date: day })
    expect(db.tables[table]!.map((row) => row.id)).toEqual([other])
    expect(recompute.mock.calls).toEqual([['user-1', day]])
  })

  it("says when it is gone already, and leaves another user's alone", async () => {
    db.tables[table]![0]!.user_id = 'user-2'
    expect(await remove()).toEqual({ success: false, error: 'RECORD_NOT_FOUND' })
    expect(db.tables[table]).toHaveLength(2)
    expect(recompute).not.toHaveBeenCalled()
  })

  it('says so when the database refuses, or no entry is named', async () => {
    fail('delete')
    expect(await remove()).toEqual({ success: false, error: 'DB_DELETE_FAILED' })
    expect(await nothing()).toEqual({ success: false, error: 'MISSING_PARAMS' })
    expect(db.tables[table]).toHaveLength(2)
    expect(recompute).not.toHaveBeenCalled()
  })
})

describe('deleting a workout trained in the app', () => {
  it.each([
    ['has sets', { workout_set_logs: [{ id: 'set-1' }] }],
    ['is a session', { session_revision: 4 }],
  ])('is refused until the user agreed, when it %s', async (_, extra) => {
    Object.assign(db.tables.workout_logs![0]!, extra)
    expect(await deleteWorkoutLog(id)).toEqual({ success: false, error: 'WORKOUT_HAS_SETS' })
    expect(db.tables.workout_logs).toHaveLength(2)
    expect(await deleteWorkoutLog(id, true)).toMatchObject({ success: true, date: day })
    expect(db.tables.workout_logs).toHaveLength(1)
  })

  it('is refused when its sets could not be looked up', async () => {
    fail('select')
    expect(await deleteWorkoutLog(id)).toEqual({ success: false, error: 'DB_DELETE_FAILED' })
    expect(db.tables.workout_logs).toHaveLength(2)
  })
})

describe.each([
  {
    kind: 'food',
    table: 'food_logs',
    update: (which: string, move?: typeof to) => updateDietLog(which, soup as never, move),
  },
  {
    kind: 'workout',
    table: 'workout_logs',
    update: (which: string, move?: typeof to) => updateWorkoutLog(which, run, move),
  },
])('an edit of a $kind that does not get through', ({ table, update }) => {
  it.each(['select', 'update'] as const)('changes nothing when the %s fails', async (kind) => {
    const before = structuredClone(db.tables[table])
    fail(kind)
    expect(await update(id, to)).toEqual({ success: false, error: 'DB_UPDATE_FAILED' })
    expect(db.tables[table]).toEqual(before)
    expect(recompute).not.toHaveBeenCalled()
  })

  it('says when no entry is named, or it was deleted meanwhile', async () => {
    expect(await update('')).toEqual({ success: false, error: 'MISSING_ORIGINAL_ID' })
    db.tables[table] = []
    expect(await update(id)).toEqual({ success: false, error: 'ORIGINAL_RECORD_GONE' })
    expect(recompute).not.toHaveBeenCalled()
  })
})
const to = { from: day, date: '2026-06-30', time: '12:30' }
