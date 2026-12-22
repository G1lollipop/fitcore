/** The last days as Record and Trends show them: one row per day, oldest first. */

import type { NutritionDayData } from '@/app/actions/history'
import type { WorkoutLogItem } from '@/app/actions/types'
import { sumMacros } from '@/lib/metrics/macros'
import { addDays } from '@/lib/utils/date'

export interface WeekDay {
  date: string
  calories: number
  protein: number
  carbs: number
  fat: number
  workouts: number
  minutes: number
  burned: number
  /** Anything logged at all; a day without is left out of averages. */
  logged: boolean
}

export function buildWeek(
  todayStr: string,
  diet: Record<string, NutritionDayData> | undefined,
  workouts: Record<string, WorkoutLogItem[]> | undefined,
  length = 7
): WeekDay[] {
  return Array.from({ length }, (_, i) => {
    const date = addDays(todayStr, i + 1 - length)
    const foods = (diet?.[date]?.dietLogs ?? []).filter((log) => !log.pending)
    const sessions = (workouts?.[date] ?? []).filter((log) => !log.pending)
    const { calories, protein, carbs, fat } = sumMacros(foods)
    return {
      date,
      calories,
      protein,
      carbs,
      fat,
      workouts: sessions.length,
      minutes: sessions.reduce((sum, log) => sum + (log.duration_minutes ?? 0), 0),
      burned: sessions.reduce((sum, log) => sum + (log.calories_burned ?? 0), 0),
      logged: foods.length + sessions.length > 0,
    }
  })
}

/**
 * Days in a row with something logged, at most the days given. A day that is not over
 * cannot be missed yet, so until something is logged today the streak is the
 * one that ended yesterday.
 */
export function streakOf(week: WeekDay[]): number {
  const days = [...week].reverse()
  if (days[0] && !days[0].logged) days.shift()
  const gap = days.findIndex((day) => !day.logged)
  return gap === -1 ? days.length : gap
}

/**
 * The days an average is taken over: those with food on them, without today
 * (the last day), which is still being eaten and would pull it down.
 */
export function averagedDays(week: WeekDay[]): WeekDay[] {
  return week.slice(0, -1).filter((day) => day.calories > 0)
}
