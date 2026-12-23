import { z } from 'zod'
import { MAX_STORED_NUMBER, PORTIONS } from '@/lib/metrics/meal-parts'

const portion = z.union(PORTIONS.map((value) => z.literal(value)))
const amount = z.number().min(0).max(MAX_STORED_NUMBER)

/** The same rules as `food_logs_meal_check` in the database. */
export const storedMealSchema = z.strictObject({
  name: z.string().min(1).max(200),
  portion,
  foods: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(100),
        amount: z.string().min(1).max(24).optional(),
        calories: amount,
        protein: amount,
        carbs: amount,
        fat: amount,
        portion: z.union([z.literal(0), portion]),
      })
    )
    .min(1)
    .max(12),
})
