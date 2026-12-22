import { queryOptions } from '@tanstack/react-query'
import { getNutritionByDate, getNutritionRange, getWorkoutHistory } from '@/app/actions/history'
import { addDays } from '@/lib/utils/date'
import { nutritionRangeKey } from './history'

/**
 * The history actions as React Query reads. The actions answer a failed read
 * with nothing at all (a day without entries still comes back, empty); here
 * that becomes an error, so it is tried again and never replaces days that
 * were already loaded.
 */
function loaded<T extends object>(data: T | null): T {
  if (!data || Object.keys(data).length === 0) throw new Error('Could not read the history')
  return data
}

export const readNutritionDay = async (date: string) => loaded(await getNutritionByDate(date))

export const readNutritionRange = async (start: string, end: string) =>
  loaded(await getNutritionRange(start, end))

/** The last seven days of food, up to `today`. Record reads it in the background after login. */
export const recordWeekNutrition = (today: string) => {
  const start = addDays(today, -6)
  return queryOptions({
    queryKey: [...nutritionRangeKey, start, today],
    queryFn: () => readNutritionRange(start, today),
    staleTime: 5 * 60 * 1000,
  })
}

export const readWorkoutRange = async (start: string, end: string) =>
  loaded(await getWorkoutHistory(start, end))
