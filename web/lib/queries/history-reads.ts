import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { getNutritionByDate, getNutritionRange, getWorkoutHistory } from '@/app/actions/history'
import { addDays } from '@/lib/utils/date'
import type { NutritionDayData } from '@/app/actions/history'
import { nutritionKey, nutritionRangeKey, workoutsRangeKey } from './history'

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

/** Lines still being parsed are only known here, so a read keeps them (as `syncDay` does). */
export async function readNutritionRange(qc: QueryClient, start: string, end: string) {
  const days = loaded(await getNutritionRange(start, end))
  return Object.fromEntries(
    Object.entries(days).map(([date, day]) => {
      const pending = (
        qc.getQueryData<NutritionDayData>(nutritionKey(date))?.dietLogs ?? []
      ).filter((log) => log.pending)
      return [date, pending.length ? { ...day, dietLogs: [...day.dietLogs, ...pending] } : day]
    })
  )
}

/** The last seven days of food, up to `today`. Record reads it in the background after login. */
export const recordWeekNutrition = (today: string) => {
  const start = addDays(today, -6)
  return queryOptions({
    queryKey: [...nutritionRangeKey, start, today],
    queryFn: ({ client }) => readNutritionRange(client, start, today),
    staleTime: 5 * 60 * 1000,
  })
}

export const readWorkoutRange = async (start: string, end: string) =>
  loaded(await getWorkoutHistory(start, end))

/**
 * The days a 30-day view needs beside the week Record already holds, so that week
 * is neither read twice nor again after a change to one of the older days.
 */
export const recordOlderDays = (today: string) => {
  const start = addDays(today, -29)
  const end = addDays(today, -7)
  return {
    food: queryOptions({
      queryKey: [...nutritionRangeKey, start, end],
      queryFn: ({ client }) => readNutritionRange(client, start, end),
      staleTime: 5 * 60 * 1000,
    }),
    workouts: queryOptions({
      queryKey: [...workoutsRangeKey, start, end],
      queryFn: () => readWorkoutRange(start, end),
      staleTime: 5 * 60 * 1000,
    }),
  }
}
