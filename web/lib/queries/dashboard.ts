'use client'

import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDashboardData } from '@/app/actions/dashboard'
import type {
  DashboardData,
  DietLogItem,
  WorkoutLogItem,
} from '@/app/actions/types'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { quickLogItemsToRows } from './quick-log-rows'

/**
 * Single cache key for the home dashboard payload (always "today" scoped).
 * Mutations elsewhere patch this entry directly so the rings/totals update
 * instantly without a 6-query server round-trip.
 */
export const DASHBOARD_KEY = ['dashboard', 'today'] as const

export function useDashboardData(initialData: DashboardData | null) {
  return useQuery({
    queryKey: DASHBOARD_KEY,
    queryFn: async () => {
      const data = await getDashboardData()
      return data
    },
    // Seed first paint from the server component; never refetch on mount.
    initialData,
  })
}

type TodayPatch = (today: DashboardData['today']) => DashboardData['today']

function applyTodayPatch(
  prev: DashboardData | null | undefined,
  patch: TodayPatch
): DashboardData | null {
  if (!prev) return prev ?? null
  return { ...prev, today: patch(prev.today) }
}

/**
 * Optimistic cache mutators for the dashboard. Every logging surface uses
 * these instead of refetching, which is the core of the "instant" feel.
 */
export function useDashboardActions() {
  const qc = useQueryClient()

  const patchToday = useCallback(
    (patch: TodayPatch) => {
      qc.setQueryData<DashboardData | null>(DASHBOARD_KEY, (prev) =>
        applyTodayPatch(prev, patch)
      )
    },
    [qc]
  )

  /** Apply parsed quick-log items (food + workout) to today's totals + logs. */
  const applyQuickLogItems = useCallback(
    (items: QuickLogResult[]) => {
      patchToday((today) => {
        const next = { ...today }
        const dietLogs = [...next.diet_logs]
        const workoutLogs = [...next.workout_logs]
        const foodIds = new Set(dietLogs.map((log) => log.id))
        const workoutIds = new Set(workoutLogs.map((log) => log.id))
        const { foods, workouts } = quickLogItemsToRows(items, new Date().toISOString())
        for (const row of foods) {
          if (foodIds.has(row.id)) continue
          foodIds.add(row.id)
          dietLogs.push(row)
          next.total_calories += row.calories
          next.total_protein += row.protein
          next.total_carbs += row.carbs
          next.total_fat += row.fat
        }
        for (const row of workouts) {
          if (workoutIds.has(row.id)) continue
          workoutIds.add(row.id)
          workoutLogs.push(row)
          next.calories_burned += row.calories_burned
          next.workout_duration += row.duration_minutes
        }
        next.diet_logs = dietLogs
        next.workout_logs = workoutLogs
        return next
      })
    },
    [patchToday]
  )

  const applyDietLog = useCallback(
    (item: DietLogItem) => {
      patchToday((today) => ({
        ...today,
        total_calories: today.total_calories + item.calories,
        total_protein: today.total_protein + item.protein,
        total_carbs: today.total_carbs + item.carbs,
        total_fat: today.total_fat + item.fat,
        diet_logs: [...today.diet_logs, item],
      }))
    },
    [patchToday]
  )

  const applyWorkoutLog = useCallback(
    (item: WorkoutLogItem) => {
      patchToday((today) => ({
        ...today,
        calories_burned: today.calories_burned + item.calories_burned,
        workout_duration: today.workout_duration + item.duration_minutes,
        workout_logs: [...today.workout_logs, item],
      }))
    },
    [patchToday]
  )

  /** Take deleted rows out of today's logs and totals. */
  const removeLogs = useCallback(
    (ids: ReadonlySet<string>) => {
      patchToday((today) => {
        const foods = today.diet_logs.filter((log) => ids.has(log.id))
        const workouts = today.workout_logs.filter((log) => ids.has(log.id))
        const sum = <T,>(rows: T[], pick: (row: T) => number) =>
          rows.reduce((total, row) => total + pick(row), 0)
        return {
          ...today,
          total_calories: today.total_calories - sum(foods, (f) => f.calories),
          total_protein: today.total_protein - sum(foods, (f) => f.protein),
          total_carbs: today.total_carbs - sum(foods, (f) => f.carbs),
          total_fat: today.total_fat - sum(foods, (f) => f.fat),
          calories_burned: today.calories_burned - sum(workouts, (w) => w.calories_burned),
          workout_duration: today.workout_duration - sum(workouts, (w) => w.duration_minutes),
          diet_logs: today.diet_logs.filter((log) => !ids.has(log.id)),
          workout_logs: today.workout_logs.filter((log) => !ids.has(log.id)),
        }
      })
    },
    [patchToday]
  )

  /** Background refetch — used when we don't have the delta locally. */
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
  }, [qc])

  return {
    patchToday,
    applyQuickLogItems,
    applyDietLog,
    applyWorkoutLog,
    removeLogs,
    invalidate,
  }
}
