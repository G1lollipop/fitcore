/** The last seven days as Record shows them: one row per day, oldest first. */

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
  workouts: Record<string, WorkoutLogItem[]> | undefined
): WeekDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(todayStr, i - 6)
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

/** Days in a row with something logged, ending today; at most seven. */
export function streakOf(week: WeekDay[]): number {
  const gap = [...week].reverse().findIndex((day) => !day.logged)
  return gap === -1 ? week.length : gap
}
