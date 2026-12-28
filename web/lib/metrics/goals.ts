import type { UserGoals } from '@/app/actions/types'

export interface NutritionGoals {
  calories: number
  protein: number
  carbs: number
  fat: number
}

/**
 * Shared fallback daily nutrition targets used across dashboard reads, Record
 * reads, optimistic history cache placeholders, and initial settings creation.
 *
 * Intentionally NOT used by `TodayMetrics` (which preserves 0 / absent-goal
 * presentation) or `lib/ai/coach/user-context.ts` (which tells the coach when no
 * target is configured).
 */
export const DEFAULT_NUTRITION_GOALS: Readonly<NutritionGoals> = {
  calories: 2500,
  protein: 150,
  carbs: 300,
  fat: 80,
}

export interface GoalColumns {
  target_calories: number | null
  target_protein: number | null
  target_carbs: number | null
  target_fat: number | null
}

/**
 * Map a `user_settings` row to nutrition goals.
 *
 * - Calories must be a positive daily target (settings validation rejects 0
 *   calories as invalid), so null/undefined/0 fall back to the default (`||`).
 * - Macro targets allow 0 (`updateDietPlan` accepts and persists 0 for
 *   protein, carbs, and fat), so only null/undefined fall back (`??`).
 */
export function goalsFromSettings(
  row: Partial<GoalColumns> | null | undefined
): NutritionGoals {
  return {
    calories: row?.target_calories || DEFAULT_NUTRITION_GOALS.calories,
    protein: row?.target_protein ?? DEFAULT_NUTRITION_GOALS.protein,
    carbs: row?.target_carbs ?? DEFAULT_NUTRITION_GOALS.carbs,
    fat: row?.target_fat ?? DEFAULT_NUTRITION_GOALS.fat,
  }
}

export function toUserGoals(goals: NutritionGoals): UserGoals {
  return {
    target_calories: goals.calories,
    target_protein: goals.protein,
    target_carbs: goals.carbs,
    target_fat: goals.fat,
  }
}

export function defaultGoalColumns(): UserGoals {
  return toUserGoals(DEFAULT_NUTRITION_GOALS)
}
