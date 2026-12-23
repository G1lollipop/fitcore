'use client'

import { useQuery } from '@tanstack/react-query'
import { addDays, getTodayDate } from '@/lib/utils/date'
import { workoutsRangeKey } from './history'
import { readWorkoutRange, recordWeekNutrition } from './history-reads'

/** The workouts of the week Record loads in the background. This only watches it. */
function useRecordWorkouts(today: string) {
  const start = addDays(today, -6)
  return useQuery({
    queryKey: [...workoutsRangeKey, start, today],
    queryFn: () => readWorkoutRange(start, today),
    enabled: false,
  })
}

/** The last time a workout of this name was done in the six days before today, if that is known. */
export function useLastWorkout(name: string | undefined) {
  const today = getTodayDate()
  const { data } = useRecordWorkouts(today)
  const days = Object.entries(data ?? {}).filter(([date]) => date < today)
  for (const [date, logs] of days.sort(([a], [b]) => b.localeCompare(a))) {
    const log = logs.findLast((entry) => entry.workout_name === name)
    if (log) return { date, log }
  }
  return null
}

/**
 * Whether anything was logged in the six days before today, from the two weeks
 * Record loads in the background. Like `useFrequentFoods` this only watches them
 * and reads nothing. A week that could not be read, or is waiting for a
 * connection, is `unread`, never `none`.
 */
export function useEarlierLogs(): 'loading' | 'some' | 'none' | 'unread' {
  const today = getTodayDate()
  const food = useQuery({ ...recordWeekNutrition(today), enabled: false })
  const workouts = useRecordWorkouts(today)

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
