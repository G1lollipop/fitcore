import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { ActionError } from '@/lib/errors'
import {
  dietLogInputSchema,
  firstZodError,
  nutritionRecommendationSchema,
  onboardingDataSchema,
  planMetaSchema,
  workoutLogInputSchema,
} from '../schemas'

/** The action's `error` field for an input, or 'ok' when it parses. */
const errorFor = (schema: z.ZodType, input: unknown) => {
  const parsed = schema.safeParse(input)
  return parsed.success ? 'ok' : firstZodError(parsed.error)
}

const food = { food_name: 'Oatmeal', calories: 300, protein: 10, carbs: 50, fat: 6 }
const workout = { workout_name: 'Run', sets: null, duration_minutes: 30, calories_burned: 250 }
const profile = { gender: 'female', age: 30, height: 165, weight: 60, activityLevel: 'moderate' }
const plan = { name: 'Push Pull Legs', frequency_per_week: 3 }

describe('firstZodError', () => {
  it('returns the ActionError code a schema sets', () => {
    expect(errorFor(onboardingDataSchema, { ...profile, age: 12 })).toBe(ActionError.AGE_INVALID)
    expect(errorFor(dietLogInputSchema, { ...food, food_name: '   ' })).toBe(
      ActionError.FOOD_NAME_REQUIRED
    )
  })

  it("returns VALIDATION_FAILED instead of zod's own wording", () => {
    const codes = new Set<string>(Object.values(ActionError))
    for (const [schema, input] of [
      [onboardingDataSchema, { ...profile, age: 'thirty' }],
      [onboardingDataSchema, { ...profile, gender: 'other' }],
      [onboardingDataSchema, { ...profile, height: undefined }],
      [onboardingDataSchema, null],
      [dietLogInputSchema, { ...food, calories: 100_001 }],
      [workoutLogInputSchema, { ...workout, sets: 2.5 }],
      [planMetaSchema, 'not an object'],
    ] as const) {
      const error = errorFor(schema, input)
      expect(error, JSON.stringify(input)).toBe(ActionError.VALIDATION_FAILED)
      expect(codes.has(error)).toBe(true)
    }
  })
})

describe('dietLogInputSchema', () => {
  it('accepts valid input, trims the name and drops unknown properties', () => {
    const parsed = dietLogInputSchema.parse({ ...food, food_name: '  Oatmeal ', extra: 'x' })
    expect(parsed).toEqual(food)
  })

  it('checks macros at their bounds and rejects non-finite numbers', () => {
    expect(errorFor(dietLogInputSchema, { ...food, calories: 0 })).toBe('ok')
    expect(errorFor(dietLogInputSchema, { ...food, calories: 100_000 })).toBe('ok')
    for (const calories of [-1, 100_000.5, Number.NaN, Infinity, -Infinity, '300']) {
      expect(errorFor(dietLogInputSchema, { ...food, calories })).toBe(
        ActionError.VALIDATION_FAILED
      )
    }
  })

  it('limits the food name to 200 characters', () => {
    expect(errorFor(dietLogInputSchema, { ...food, food_name: 'a'.repeat(200) })).toBe('ok')
    expect(errorFor(dietLogInputSchema, { ...food, food_name: 'a'.repeat(201) })).toBe(
      ActionError.FOOD_NAME_TOO_LONG
    )
  })
})

describe('workoutLogInputSchema', () => {
  it('accepts null sets and whole numbers up to the ceiling', () => {
    expect(errorFor(workoutLogInputSchema, workout)).toBe('ok')
    expect(errorFor(workoutLogInputSchema, { ...workout, sets: 100_000 })).toBe('ok')
    expect(errorFor(workoutLogInputSchema, { ...workout, duration_minutes: 100_001 })).toBe(
      ActionError.VALIDATION_FAILED
    )
    expect(errorFor(workoutLogInputSchema, { ...workout, workout_name: '' })).toBe(
      ActionError.WORKOUT_NAME_REQUIRED
    )
  })
})

describe('onboardingDataSchema', () => {
  it('keeps the per-field codes at both bounds', () => {
    expect(errorFor(onboardingDataSchema, { ...profile, age: 13 })).toBe('ok')
    expect(errorFor(onboardingDataSchema, { ...profile, age: 120 })).toBe('ok')
    for (const age of [12, 121, 30.5]) {
      expect(errorFor(onboardingDataSchema, { ...profile, age })).toBe(ActionError.AGE_INVALID)
    }
    expect(errorFor(onboardingDataSchema, { ...profile, height: 50 })).toBe('ok')
    expect(errorFor(onboardingDataSchema, { ...profile, height: 260.5 })).toBe(
      ActionError.HEIGHT_INVALID
    )
    expect(errorFor(onboardingDataSchema, { ...profile, weight: 19 })).toBe(
      ActionError.WEIGHT_INVALID
    )
  })
})

describe('nutritionRecommendationSchema and planMetaSchema', () => {
  it('apply their length and range limits', () => {
    const rec = {
      targetCalories: 2000,
      targetProtein: 120,
      targetCarbs: 220,
      targetFat: 70,
      bmr: 1400,
      tdee: 2100,
      aiAdvice: 'a'.repeat(2000),
    }
    expect(errorFor(nutritionRecommendationSchema, rec)).toBe('ok')
    expect(errorFor(nutritionRecommendationSchema, { ...rec, aiAdvice: 'a'.repeat(2001) })).toBe(
      ActionError.VALIDATION_FAILED
    )

    expect(errorFor(planMetaSchema, { ...plan, frequency_per_week: 7 })).toBe('ok')
    for (const frequency_per_week of [0, 8, 2.5]) {
      expect(errorFor(planMetaSchema, { ...plan, frequency_per_week })).toBe(
        ActionError.FREQUENCY_INVALID
      )
    }
    expect(errorFor(planMetaSchema, { ...plan, name: 'a'.repeat(101) })).toBe(
      ActionError.PLAN_NAME_TOO_LONG
    )
  })
})
