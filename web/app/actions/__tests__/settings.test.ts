import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), update: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.auth }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
      // The condition on the preferences is tested in lib/settings/__tests__/goal-store.test.ts.
      update: (values: unknown) => {
        let user: unknown
        const query = {
          eq: (column: string, value: unknown) => {
            if (column === 'user_id') user = value
            return query
          },
          is: () => query,
          select: () => query,
          then: (done: (answer: unknown) => unknown) => done(mocks.update(values, user)),
        }
        return query
      },
    }),
  },
}))

import { calculateDailyTargets } from '@/lib/metrics/daily-targets'
import { updateDietPlan, updateUnits, updateUserSettings, type UpdateSettingsInput } from '../settings'

const targets = { calories: 2200, protein: 140.4, carbs: 250, fat: 70 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, userId: 'user-1' })
  mocks.update.mockReturnValue({ data: [{ user_id: 'user-1' }], error: null })
  mocks.read.mockResolvedValue({ data: { preferences: null }, error: null })
})

describe('updateDietPlan', () => {
  it('saves the macro targets the dialog sends, rounded to whole numbers', async () => {
    expect(await updateDietPlan(targets)).toEqual({ success: true })
    expect(mocks.update).toHaveBeenCalledWith(
      {
        target_calories: 2200,
        target_protein: 140,
        target_carbs: 250,
        target_fat: 70,
        preferences: { customTargets: true },
      },
      'user-1'
    )
  })

  it('rejects out-of-range values without writing', async () => {
    expect((await updateDietPlan({ ...targets, calories: -1 })).success).toBe(false)
    expect((await updateDietPlan({ ...targets, fat: Number.NaN })).success).toBe(false)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('accepts targets at their bounds and returns the localized codes outside them', async () => {
    expect(await updateDietPlan({ ...targets, calories: 800, fat: 0 })).toEqual({
      success: true,
    })
    expect(await updateDietPlan({ ...targets, calories: 10_000, protein: 2_000 })).toEqual({ success: true })
    expect(mocks.update).toHaveBeenCalledTimes(2)

    const calorieError = { success: false, error: 'CALORIE_TARGET_INVALID' }
    expect(await updateDietPlan({ ...targets, calories: 799.9 })).toEqual(calorieError)
    expect(await updateDietPlan({ ...targets, calories: 10_001 })).toEqual(calorieError)
    expect(await updateDietPlan({ ...targets, protein: 2_000.5 })).toEqual({
      success: false,
      error: 'MACRO_TARGET_INVALID',
    })
    expect(mocks.update).toHaveBeenCalledTimes(2)
  })

  it('answers malformed input with VALIDATION_FAILED and never writes unknown fields', async () => {
    const invalid = { success: false, error: 'VALIDATION_FAILED' }
    for (const input of [
      { ...targets, calories: '2200' },
      { ...targets, calories: Infinity },
      { calories: 2200 },
      null,
    ]) {
      expect(await updateDietPlan(input as unknown as typeof targets)).toEqual(invalid)
    }
    expect(mocks.update).not.toHaveBeenCalled()

    await updateDietPlan({ ...targets, user_id: 'someone-else' } as typeof targets)
    expect(mocks.update).toHaveBeenCalledWith(
      {
        target_calories: 2200,
        target_protein: 140,
        target_carbs: 250,
        target_fat: 70,
        preferences: { customTargets: true },
      },
      'user-1'
    )
  })
})

describe('the mark for targets typed by hand', () => {
  const row = {
    gender: 'male',
    age: 30,
    height: 180,
    weight: 80,
    activity_level: 'moderate',
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  }
  const suggested = calculateDailyTargets(
    { gender: 'male', age: 30, height: 180, weight: 80, activityLevel: 'moderate' },
    'lose'
  )!
  const save = async (preferences: unknown, next: typeof targets) => {
    mocks.read.mockResolvedValue({ data: { ...row, preferences }, error: null })
    expect(await updateDietPlan(next)).toEqual({ success: true })
    return mocks.update.mock.calls.at(-1)![0]
  }

  it('is set for other numbers than the suggested ones, beside the goal', async () => {
    expect(await save({ goal: 'lose' }, { ...targets, calories: 1900 })).toMatchObject({
      target_calories: 1900,
      preferences: { goal: 'lose', customTargets: true },
    })
  })

  it('goes away once the suggestion is saved', async () => {
    const { calories, protein, carbs, fat } = suggested
    const saved = await save({ goal: 'lose', customTargets: true }, { calories, protein, carbs, fat })
    expect(saved).toMatchObject({ target_calories: calories, preferences: { goal: 'lose' } })
    expect(saved.preferences).not.toHaveProperty('customTargets')
  })

  it('is not set by a fraction that is rounded away', async () => {
    const { calories, protein, carbs, fat } = suggested
    const saved = await save({ goal: 'lose' }, { calories: calories + 0.4, protein, carbs, fat })
    expect(saved).toMatchObject({ target_calories: calories })
    expect(saved.preferences?.customTargets).toBeUndefined()
  })

  it('is not put on numbers that were only saved again', async () => {
    const same = { calories: 2000, protein: 150, carbs: 200, fat: 70 }
    expect(await save(null, same)).not.toHaveProperty('preferences')
  })

  it('saves nothing when the row cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.read.mockResolvedValue({ data: null, error: { message: 'timeout' } })
    expect(await updateDietPlan(targets)).toEqual({ success: false, error: 'SAVE_FAILED' })
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

describe('updateUserSettings', () => {
  const profile: UpdateSettingsInput = {
    gender: 'male',
    age: 34,
    height: 180,
    weight: 78.5,
    activityLevel: 'light',
  }

  it('saves the profile fields and nothing else', async () => {
    const withExtra = { ...profile, target_calories: 1 } as UpdateSettingsInput
    expect(await updateUserSettings(withExtra)).toEqual({ success: true })
    expect(mocks.update).toHaveBeenCalledWith(
      { gender: 'male', age: 34, height: 180, weight: 78.5, activity_level: 'light' },
      'user-1'
    )
  })

  it('returns per-field codes, or VALIDATION_FAILED for malformed values, without writing', async () => {
    expect(await updateUserSettings({ ...profile, age: 121 })).toEqual({
      success: false,
      error: 'AGE_INVALID',
    })
    expect(await updateUserSettings({ ...profile, weight: 401 })).toEqual({
      success: false,
      error: 'WEIGHT_INVALID',
    })
    expect(await updateUserSettings({ ...profile, gender: 'other' } as unknown as UpdateSettingsInput)).toEqual({
      success: false,
      error: 'VALIDATION_FAILED',
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  describe('with a goal', () => {
    const person: UpdateSettingsInput = { ...profile, weight: 80 }
    const columns = { gender: 'male', age: 34, height: 180, weight: 80, activity_level: 'light' }
    const accepted = (goal: 'lose' | 'maintain' | 'gain', of = person) => {
      const { calories, protein, carbs, fat } = calculateDailyTargets(of, goal)!
      return { calories, protein, carbs, fat }
    }

    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('stores the goal and the accepted targets in one write, keeping other preferences', async () => {
      mocks.read.mockResolvedValue({
        data: { preferences: { units: 'lb', goal: 'gain', customTargets: true } },
        error: null,
      })
      const targets = accepted('lose')
      expect(await updateUserSettings({ ...person, goal: 'lose', targets })).toEqual({ success: true })
      expect(mocks.update.mock.calls).toEqual([
        [
          {
            ...columns,
            preferences: { units: 'lb', goal: 'lose' },
            target_calories: targets.calories,
            target_protein: targets.protein,
            target_carbs: targets.carbs,
            target_fat: targets.fat,
          },
          'user-1',
        ],
      ])
    })

    it('leaves the targets alone when the offer was declined', async () => {
      await updateUserSettings({ ...person, goal: 'lose' })
      expect(mocks.update).toHaveBeenCalledWith({ ...columns, preferences: { goal: 'lose' } }, 'user-1')
    })

    it('writes neither goal nor targets for a user who never chose one', async () => {
      await updateUserSettings({ ...person, goal: null })
      expect(mocks.update).toHaveBeenCalledWith(columns, 'user-1')
    })

    it.each([
      ['age 17', { ...person, age: 17 }],
      ['a BMI under 18.5', { ...person, weight: 59 }],
    ])('refuses a made-up weight-loss request at %s', async (_who, of) => {
      const targets = { ...accepted('maintain', of), calories: 1500 }
      for (const extra of [{}, { targets }]) {
        expect(await updateUserSettings({ ...of, goal: 'lose', ...extra })).toEqual({
          success: false,
          error: 'GOAL_UNAVAILABLE',
        })
      }
      // Nor can the lower number be slipped in under another goal.
      expect(await updateUserSettings({ ...of, goal: 'maintain', targets })).toEqual({
        success: false,
        error: 'TARGETS_OUTDATED',
      })
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('writes nothing when the stored preferences cannot be read or the row is gone', async () => {
      for (const answer of [
        { data: null, error: { message: 'timeout' } },
        { data: null, error: null },
      ]) {
        mocks.read.mockResolvedValueOnce(answer)
        expect(await updateUserSettings({ ...person, goal: 'lose', targets: accepted('lose') })).toEqual({
          success: false,
          error: 'SAVE_FAILED',
        })
      }
      expect(mocks.update).not.toHaveBeenCalled()
    })
  })
})

describe('updateUnits', () => {
  it('writes the choice beside the rest and never a weight or height', async () => {
    mocks.read.mockResolvedValue({
      data: { height: 180, weight: 80.37, preferences: { goal: 'lose', customTargets: true } },
      error: null,
    })
    expect(await updateUnits({ bodyUnits: 'imperial' })).toEqual({ success: true })
    expect(mocks.update.mock.calls).toEqual([
      [{ preferences: { goal: 'lose', customTargets: true, bodyUnits: 'imperial' } }, 'user-1'],
    ])
  })

  it('refuses units it does not know', async () => {
    for (const input of [{ bodyUnits: 'stone' }, { gymUnit: 'metric' }, null]) {
      expect(await updateUnits(input as never)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    }
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
