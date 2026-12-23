import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const mocks = vi.hoisted(() => ({
  userId: vi.fn(),
  tables: {} as Record<string, Row[]>,
  settingsError: null as { message: string; code?: string } | null,
  insertedSettings: [] as Row[],
}))

vi.mock('@/lib/auth/require-user', () => ({
  getUserIdOrNull: mocks.userId,
  authedUserId: async () => {
    const id = await mocks.userId()
    return id
      ? { ok: true, userId: id, isGuest: false }
      : { ok: false, result: { success: false, error: 'UNAUTHORIZED' } }
  },
}))

vi.mock('@/lib/supabaseClient', () => {
  const query = (table: string, rows: Row[]) => {
    const filters: ((row: Row) => boolean)[] = []
    const run = () => rows.filter((row) => filters.every((keep) => keep(row)))
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value)
        return builder
      },
      gte: (column: string, value: string) => {
        filters.push((row) => String(row[column]) >= value)
        return builder
      },
      lte: (column: string, value: string) => {
        filters.push((row) => String(row[column]) <= value)
        return builder
      },
      maybeSingle: async () => {
        if (table === 'user_settings' && mocks.settingsError) {
          return { data: null, error: mocks.settingsError }
        }
        return { data: run()[0] ?? null, error: null }
      },
      single: async () => {
        if (table === 'user_settings' && mocks.settingsError) {
          return { data: null, error: mocks.settingsError }
        }
        const row = run()[0] ?? null
        return row
          ? { data: row, error: null }
          : { data: null, error: { code: 'PGRST116', message: 'No rows found' } }
      },
      insert: async (payload: Row) => {
        if (table === 'user_settings') mocks.insertedSettings.push(payload)
        rows.push(payload)
        return { data: payload, error: null }
      },
      update: () => ({
        eq: async () => ({ data: null, error: null }),
      }),
      then: (resolve: (result: { data: Row[]; error: null }) => unknown) =>
        resolve({ data: run(), error: null }),
    }
    return builder
  }
  return {
    supabase: {
      from: (table: string) => query(table, (mocks.tables[table] ??= [])),
    },
  }
})

import { getDashboardData } from '../dashboard'
import { getNutritionByDate, getNutritionRange } from '../history'
import { setCurrentPlan } from '../plans'

const EXPECTED_DEFAULTS = {
  calories: 2500,
  protein: 150,
  carbs: 300,
  fat: 80,
}

beforeEach(() => {
  mocks.userId.mockReset().mockResolvedValue('user-1')
  mocks.settingsError = null
  mocks.insertedSettings = []
  mocks.tables = {
    user_settings: [],
    food_logs: [],
    workout_logs: [],
    workout_plans: [{ id: 'plan-1', creator_id: 'user-1', name: 'PPL', structure: null }],
  }
})

describe('shared default nutrition goals behavior', () => {
  it('returns 2500/150/300/80 when no user_settings row exists', async () => {
    const dash = await getDashboardData()
    expect(dash?.goals).toEqual({
      target_calories: 2500,
      target_protein: 150,
      target_carbs: 300,
      target_fat: 80,
    })
    expect((await getNutritionByDate('2026-07-07'))!.goals).toEqual(EXPECTED_DEFAULTS)
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toEqual(
      EXPECTED_DEFAULTS
    )
  })

  it('preserves valid zero macro targets while falling back on invalid zero calories across dashboard, daily, and range reads', async () => {
    mocks.tables.user_settings = [
      {
        user_id: 'user-1',
        target_calories: 2200,
        target_protein: 0,
        target_carbs: 0,
        target_fat: 0,
      },
    ]

    expect((await getDashboardData())?.goals).toEqual({
      target_calories: 2200,
      target_protein: 0,
      target_carbs: 0,
      target_fat: 0,
    })
    expect((await getNutritionByDate('2026-07-07'))!.goals).toEqual({
      calories: 2200,
      protein: 0,
      carbs: 0,
      fat: 0,
    })
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toEqual({
      calories: 2200,
      protein: 0,
      carbs: 0,
      fat: 0,
    })

    // Invalid 0 calories still falls back to 2500 while 0 macros are preserved.
    mocks.tables.user_settings = [
      {
        user_id: 'user-1',
        target_calories: 0,
        target_protein: 0,
        target_carbs: null,
        target_fat: 0,
      },
    ]

    expect((await getDashboardData())?.goals).toEqual({
      target_calories: 2500,
      target_protein: 0,
      target_carbs: 300,
      target_fat: 0,
    })
    expect((await getNutritionByDate('2026-07-07'))!.goals).toEqual({
      calories: 2500,
      protein: 0,
      carbs: 300,
      fat: 0,
    })
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toEqual({
      calories: 2500,
      protein: 0,
      carbs: 300,
      fat: 0,
    })
  })

  it('keeps mixed zero, null, undefined, and positive targets across dashboard, daily, and range reads', async () => {
    mocks.tables.user_settings = [
      {
        user_id: 'user-1',
        target_calories: 2100,
        target_protein: 180,
        target_carbs: null,
        target_fat: 0,
      },
    ]

    expect((await getDashboardData())?.goals).toEqual({
      target_calories: 2100,
      target_protein: 180,
      target_carbs: 300,
      target_fat: 0,
    })
    expect((await getNutritionByDate('2026-07-07'))!.goals).toEqual({
      calories: 2100,
      protein: 180,
      carbs: 300,
      fat: 0,
    })
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toEqual({
      calories: 2100,
      protein: 180,
      carbs: 300,
      fat: 0,
    })

    mocks.tables.user_settings = [
      {
        user_id: 'user-1',
        target_calories: undefined,
        target_protein: 0,
        target_carbs: 240,
        target_fat: undefined,
      },
    ]

    expect((await getDashboardData())?.goals).toEqual({
      target_calories: 2500,
      target_protein: 0,
      target_carbs: 240,
      target_fat: 80,
    })
    expect((await getNutritionByDate('2026-07-07'))!.goals).toEqual({
      calories: 2500,
      protein: 0,
      carbs: 240,
      fat: 80,
    })
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toEqual({
      calories: 2500,
      protein: 0,
      carbs: 240,
      fat: 80,
    })
  })

  it('returns no targets, not the defaults, when they cannot be read', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.settingsError = { message: 'db unavailable' }

    const dash = await getDashboardData()
    expect(dash?.goals).toBeNull()
    expect(dash?.failed).toEqual(['goals', 'plan'])
    expect((await getNutritionByDate('2026-07-07'))!.goals).toBeNull()
    expect((await getNutritionRange('2026-07-07', '2026-07-07'))['2026-07-07'].goals).toBeNull()
    errSpy.mockRestore()
    warnSpy.mockRestore()
  })

  it('sends the units along with the page, metric when none were chosen', async () => {
    mocks.tables.user_settings = [{ user_id: 'user-1', preferences: { goal: 'lose' } }]
    expect((await getDashboardData())?.units).toEqual({ body: 'metric', gym: null })
    mocks.tables.user_settings = [
      { user_id: 'user-1', preferences: { bodyUnits: 'imperial', gymUnit: 'kg' } },
    ]
    expect((await getDashboardData())?.units).toEqual({ body: 'imperial', gym: 'kg' })
  })

  it('returns no day for signed-out or invalid date nutrition requests', async () => {
    mocks.userId.mockResolvedValue(null)
    expect(await getNutritionByDate('2026-07-07')).toBeNull()
    mocks.userId.mockResolvedValue('user-1')
    expect(await getNutritionByDate('bad-date')).toBeNull()
  })

  it('inserts 2500/150/300/80 when setCurrentPlan creates a missing user_settings row', async () => {
    const res = await setCurrentPlan('plan-1')
    expect(res).toEqual({ success: true })
    expect(mocks.insertedSettings).toHaveLength(1)
    expect(mocks.insertedSettings[0]).toMatchObject({
      user_id: 'user-1',
      current_plan_id: 'plan-1',
      target_calories: 2500,
      target_protein: 150,
      target_carbs: 300,
      target_fat: 80,
    })
  })
})
