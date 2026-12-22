import { getNutritionByDate, getNutritionRange, getWorkoutHistory } from '@/app/actions/history'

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

export const readWorkoutRange = async (start: string, end: string) =>
  loaded(await getWorkoutHistory(start, end))
