'use client'

import { useQuery } from '@tanstack/react-query'
import { addDays, getTodayDate } from '@/lib/utils/date'
import { workoutsRangeKey } from './history'
import { readWorkoutRange, recordWeekNutrition } from './history-reads'

/**
 * Whether anything was logged in the six days before today, from the two weeks
 * Record loads in the background. Like `useFrequentFoods` this only watches them
 * and reads nothing. A week that could not be read, or is waiting for a
 * connection, is `unread`, never `none`.
 */
export function useEarlierLogs(): 'loading' | 'some' | 'none' | 'unread' {
  const today = getTodayDate()
  const start = addDays(today, -6)
  const food = useQuery({ ...recordWeekNutrition(today), enabled: false })
  const workouts = useQuery({
    queryKey: [...workoutsRangeKey, start, today],
    queryFn: () => readWorkoutRange(start, today),
    enabled: false,
  })

  const some =
    Object.entries(food.data ?? {}).some(([date, day]) => date < today && day.dietLogs.length > 0) ||
    Object.entries(workouts.data ?? {}).some(([date, logs]) => date < today && logs.length > 0)
  if (some) return 'some'
  const unread = [food, workouts].some(
    (week) => week.isError || (!week.data && week.fetchStatus === 'paused')
  )
  if (unread) return 'unread'
  return food.data && workouts.data ? 'none' : 'loading'
}
