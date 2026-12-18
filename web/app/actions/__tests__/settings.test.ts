import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), update: vi.fn(), revalidate: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.auth }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      update: (values: unknown) => ({
        eq: async (_column: string, userId: string) => mocks.update(values, userId),
      }),
    }),
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }))

import { updateDietPlan, updateUserSettings, type UpdateSettingsInput } from '../settings'

const targets = { targetCalories: 2200, targetProtein: 140.4, targetCarbs: 250, targetFat: 70 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, userId: 'user-1' })
  mocks.update.mockResolvedValue({ error: null })
})

describe('updateDietPlan', () => {
  it('saves the macro targets the dialog sends, rounded to whole numbers', async () => {
    expect(await updateDietPlan(targets)).toEqual({ success: true })
    expect(mocks.update).toHaveBeenCalledWith(
      { target_calories: 2200, target_protein: 140, target_carbs: 250, target_fat: 70 },
      'user-1'
    )
  })

  it('rejects out-of-range values without writing', async () => {
    expect((await updateDietPlan({ ...targets, targetCalories: -1 })).success).toBe(false)
    expect((await updateDietPlan({ ...targets, targetFat: Number.NaN })).success).toBe(false)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('accepts targets at their bounds and returns the localized codes outside them', async () => {
    expect(await updateDietPlan({ ...targets, targetCalories: 800, targetFat: 0 })).toEqual({
      success: true,
    })
    expect(
      await updateDietPlan({ ...targets, targetCalories: 10_000, targetProtein: 2_000 })
    ).toEqual({ success: true })
    expect(mocks.update).toHaveBeenCalledTimes(2)

    const calorieError = { success: false, error: 'CALORIE_TARGET_INVALID' }
    expect(await updateDietPlan({ ...targets, targetCalories: 799.9 })).toEqual(calorieError)
    expect(await updateDietPlan({ ...targets, targetCalories: 10_001 })).toEqual(calorieError)
    expect(await updateDietPlan({ ...targets, targetProtein: 2_000.5 })).toEqual({
      success: false,
      error: 'MACRO_TARGET_INVALID',
    })
    expect(mocks.update).toHaveBeenCalledTimes(2)
  })

  it('answers malformed input with VALIDATION_FAILED and never writes unknown fields', async () => {
    const invalid = { success: false, error: 'VALIDATION_FAILED' }
    for (const input of [
      { ...targets, targetCalories: '2200' },
      { ...targets, targetCalories: Infinity },
      { targetCalories: 2200 },
      null,
    ]) {
      expect(await updateDietPlan(input as unknown as typeof targets)).toEqual(invalid)
    }
    expect(mocks.update).not.toHaveBeenCalled()

    await updateDietPlan({ ...targets, user_id: 'someone-else' } as typeof targets)
    expect(mocks.update).toHaveBeenCalledWith(
      { target_calories: 2200, target_protein: 140, target_carbs: 250, target_fat: 70 },
      'user-1'
    )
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
    expect(
      await updateUserSettings({ ...profile, gender: 'other' } as unknown as UpdateSettingsInput)
    ).toEqual({ success: false, error: 'VALIDATION_FAILED' })
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
