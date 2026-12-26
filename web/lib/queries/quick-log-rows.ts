import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { itemLoggedAt } from '@/lib/utils/log-when'

/** Convert parsed Quick Log items into optimistic diet/workout cache rows. */
export function quickLogItemsToRows(
  items: QuickLogResult[],
  loggedAt: string
): { foods: DietLogItem[]; workouts: WorkoutLogItem[] } {
  const foods: DietLogItem[] = []
  const workouts: WorkoutLogItem[] = []
  for (const [i, item] of items.entries()) {
    const logged_at = itemLoggedAt(loggedAt, i)
    if (item.kind === 'food') {
      foods.push({
        id: item.id,
        food_name: item.name,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        logged_at,
      })
    } else {
      workouts.push({
        id: item.id,
        workout_name: item.name,
        sets: item.sets,
        duration_minutes: item.durationMinutes,
        calories_burned: item.caloriesBurned,
        logged_at,
      })
    }
  }
  return { foods, workouts }
}
