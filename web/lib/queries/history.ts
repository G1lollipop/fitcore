'use client'

import { useCallback } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { NutritionDayData } from '@/app/actions/history'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { quickLogItemsToRows } from './quick-log-rows'

/**
 * React Query keys for the per-day and Record-range caches. Centralised here so
 * the logging surfaces (home Quick Log, add-food, add-workout) and the views that
 * read these caches patch and invalidate the same entries without
 * stringly-typed drift.
 */
export const nutritionKey = (dateStr: string) => ['nutrition', dateStr] as const
export const workoutsKey = (dateStr: string) => ['workouts', dateStr] as const
/** Prefixes of the Record tab's date-range queries (see `history-center.tsx`). */
export const nutritionRangeKey = ['nutrition', 'range'] as const
export const workoutsRangeKey = ['workouts', 'range'] as const

/**
 * Patch a day in every loaded Record range that holds it — Record renders from
 * those, so the change shows there at once instead of after a refetch (several
 * seconds: server actions run one at a time).
 */
function patchRanges<T>(
  qc: QueryClient,
  queryKey: readonly string[],
  dateStr: string,
  fn: (day: T) => T
) {
  // Writing data marks a query fresh. One waiting to be read again still has to be.
  const invalidated = qc
    .getQueryCache()
    .findAll({ queryKey, predicate: (query) => query.state.isInvalidated })
  qc.setQueriesData<Record<string, T>>({ queryKey }, (old) => {
    const day = old?.[dateStr]
    return day ? { ...old, [dateStr]: fn(day) } : undefined // undefined: leave it alone
  })
  for (const query of invalidated) query.invalidate()
}

function patchNutrition(
  qc: QueryClient,
  dateStr: string,
  fn: (logs: DietLogItem[]) => DietLogItem[]
) {
  qc.setQueryData<NutritionDayData>(nutritionKey(dateStr), (old) => ({
    goals: old?.goals ?? null,
    dietLogs: fn(old?.dietLogs ?? []),
  }))
  patchRanges<NutritionDayData>(qc, nutritionRangeKey, dateStr, (day) => ({
    ...day,
    dietLogs: fn(day.dietLogs),
  }))
}

function patchWorkouts(
  qc: QueryClient,
  dateStr: string,
  fn: (logs: WorkoutLogItem[]) => WorkoutLogItem[]
) {
  qc.setQueryData<WorkoutLogItem[]>(workoutsKey(dateStr), (old) => fn(old ?? []))
  patchRanges(qc, workoutsRangeKey, dateStr, fn)
}

/**
 * Make a day's cached entries the ones the server just returned, in the day
 * caches and in Record. Lines still being parsed are only known here, so they
 * stay.
 */
export function syncDay(
  qc: QueryClient,
  dateStr: string,
  rows: { dietLogs: DietLogItem[]; workoutLogs: WorkoutLogItem[] }
) {
  patchNutrition(qc, dateStr, (logs) => [...rows.dietLogs, ...logs.filter((log) => log.pending)])
  patchWorkouts(qc, dateStr, () => rows.workoutLogs)
}

/**
 * Optimistic cache mutators + invalidation for the History day caches.
 *
 * These mirror `useDashboardActions` (which owns the home "today" cache): the
 * logging surfaces patch the visible day instantly (a `pending: true`
 * placeholder while the model runs, then the resolved rows) and reconcile
 * against the server via `invalidateDate`.
 */
export function useHistoryActions() {
  const qc = useQueryClient()

  /** Put a food (saved, or a pending placeholder) into a day's nutrition cache, once per id. */
  const addPendingFood = useCallback(
    (dateStr: string, item: DietLogItem) => {
      patchNutrition(qc, dateStr, (logs) => [...logs.filter((log) => log.id !== item.id), item])
    },
    [qc]
  )

  /** A food as Record shows it now. */
  const findFood = useCallback(
    (dateStr: string, id: string) =>
      qc
        .getQueriesData<Record<string, NutritionDayData>>({ queryKey: nutritionRangeKey })
        .flatMap(([, days]) => days?.[dateStr]?.dietLogs ?? [])
        .find((log) => log.id === id),
    [qc]
  )

  /** Remove a food row (used to drop a failed placeholder). */
  const removeFood = useCallback(
    (dateStr: string, id: string) => {
      patchNutrition(qc, dateStr, (logs) => logs.filter((d) => d.id !== id))
    },
    [qc]
  )

  /** Put a workout into a day's workout cache, once per id. */
  const addPendingWorkout = useCallback(
    (dateStr: string, item: WorkoutLogItem) => {
      patchWorkouts(qc, dateStr, (logs) => [...logs.filter((log) => log.id !== item.id), item])
    },
    [qc]
  )

  const removeWorkout = useCallback(
    (dateStr: string, id: string) => {
      patchWorkouts(qc, dateStr, (logs) => logs.filter((w) => w.id !== id))
    },
    [qc]
  )

  /**
   * Reconcile a resolved quick-log against a day: drop the generic pending
   * placeholder, then splice the parsed foods/workouts into their caches so the
   * items are visible (and editable) the instant the user opens Record.
   */
  const applyResolvedQuickLog = useCallback(
    (
      dateStr: string,
      tempId: string | undefined,
      items: QuickLogResult[],
      loggedAt = new Date().toISOString()
    ) => {
      const { foods, workouts } = quickLogItemsToRows(items, loggedAt)
      patchNutrition(qc, dateStr, (logs) => {
        const existing = tempId ? logs.filter((log) => log.id !== tempId) : logs
        const ids = new Set(existing.map((log) => log.id))
        return [...existing, ...foods.filter((log) => !ids.has(log.id))]
      })
      if (workouts.length) patchWorkouts(qc, dateStr, (logs) => {
        const ids = new Set(logs.map((log) => log.id))
        return [...logs, ...workouts.filter((log) => !ids.has(log.id))]
      })
    },
    [qc]
  )

  /**
   * Background refetch of a day to reconcile against the server: its own
   * caches and the Record tab's range queries, which are what Record actually
   * renders (`['nutrition'|'workouts', 'range', …]` — not matched by the
   * day's key, so without this a change stays invisible there).
   */
  const invalidateDate = useCallback(
    (dateStr: string) => {
      void qc.invalidateQueries({ queryKey: nutritionKey(dateStr) })
      void qc.invalidateQueries({ queryKey: workoutsKey(dateStr) })
      void qc.invalidateQueries({ queryKey: nutritionRangeKey })
      void qc.invalidateQueries({ queryKey: workoutsRangeKey })
    },
    [qc]
  )

  /** Refetch one kind of entry, or both, in the loaded Record ranges that hold the day. */
  const invalidateRecordDay = useCallback(
    (dateStr: string, kind: 'food' | 'workout' | 'both') => {
      for (const queryKey of [
        ...(kind === 'workout' ? [] : [nutritionRangeKey]),
        ...(kind === 'food' ? [] : [workoutsRangeKey]),
      ]) {
        void qc.invalidateQueries({
          queryKey,
          predicate: ({ queryKey: [, , start, end] }) =>
            (start as string) <= dateStr && dateStr <= (end as string),
        })
      }
    },
    [qc]
  )

  return {
    addPendingFood,
    findFood,
    removeFood,
    addPendingWorkout,
    removeWorkout,
    applyResolvedQuickLog,
    invalidateDate,
    invalidateRecordDay,
  }
}
