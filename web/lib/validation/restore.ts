import { z } from 'zod'
import { isDateStr } from '@/lib/utils/date'
import { storedMealSchema } from '@/lib/validation/stored-meal'

/**
 * A deleted entry on its way back. It was stored before, so nothing is trimmed,
 * rounded or held to the limits for new entries: a restore must not change or
 * refuse what was there. Only what the columns could never hold is refused.
 */
const whole = z.number().int().min(-2_147_483_648).max(2_147_483_647)

const row = {
  id: z.guid(),
  date: z.string().refine(isDateStr),
  logged_at: z.iso.datetime({ offset: true }),
}

export const restoreFoodSchema = z.object({
  ...row,
  food_name: z.string().max(10_000),
  calories: whole,
  protein: whole,
  carbs: whole,
  fat: whole,
  // The entry comes back in any case, if need be without its foods.
  meal: storedMealSchema.nullish().catch(null),
})

export const restoreWorkoutSchema = z.object({
  ...row,
  workout_name: z.string().max(10_000),
  sets: whole.nullable(),
  duration_minutes: whole,
  calories_burned: whole,
})
