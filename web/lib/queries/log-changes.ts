'use client'

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DashboardData, DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { addDays, getTodayDate, weekdayIndex } from '@/lib/utils/date'
import { DASHBOARD_KEY, useDashboardActions } from './dashboard'
import { nutritionRangeKey, useHistoryActions } from './history'

/** Entries added, edited or deleted on a day shown in Record. */
export interface DayChange {
  date: string
  /** `both`: one sentence can become food and workouts. */
  kind: 'food' | 'workout' | 'both'
  /** Record's caches already hold the result, exactly as the server stored it. */
  patched: boolean
  /** An edited entry as it is now stored, or several that were moved together. */
  edited?: DietLogItem | WorkoutLogItem | (DietLogItem | WorkoutLogItem)[]
  /** The day an edited entry is on now, when that is not `date`. */
  movedTo?: string
  /** Other days it may have been on meanwhile, from saves that were not confirmed. */
  tried?: string[]
}

/**
 * What to read again after a save. Server actions run one at a time, so every
 * read here delays the next log: each handler asks only for what the caches do
 * not already hold. A dashboard read also brings Record's copy of today up to
 * date (see `useDashboardData`).
 */
export function useLogChanges() {
  const qc = useQueryClient()
  const {
    invalidate: refreshToday,
    applyDietLog,
    applyWorkoutLog,
    removeLogs,
  } = useDashboardActions()
  const {
    invalidateDate,
    invalidateRecordDay,
    addPendingFood,
    removeFood,
    addPendingWorkout,
    removeWorkout,
  } = useHistoryActions()

  /**
   * Entries were added to or removed from every cache for `patchedDate`: there
   * is nothing to read. Without a date, or when the page shows another day (it
   * stayed open past midnight) or could not load this one, everything is read
   * again.
   */
  const handleLogged = useCallback(
    (patchedDate?: string) => {
      const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
      if (patchedDate && shown?.today && patchedDate === shown.date) return
      refreshToday()
      invalidateDate(getTodayDate())
    },
    [qc, refreshToday, invalidateDate]
  )

  /**
   * Show an edited entry everywhere at once, on the day it is on now and no other.
   * The read that follows takes a moment, and until then nothing may work from the
   * old values and save them again.
   */
  const showEdited = useCallback(
    (log: DietLogItem | WorkoutLogItem, days: string[], to: string) => {
      const isFood = 'food_name' in log
      const others = days.filter((day) => day !== to)
      if (others.length > 0) removeLogs(new Set([log.id]))
      for (const day of others) {
        if (isFood) removeFood(day, log.id)
        else removeWorkout(day, log.id)
      }
      const onToday = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)?.date === to
      if (isFood) {
        if (onToday) applyDietLog(log)
        addPendingFood(to, log)
      } else {
        if (onToday) applyWorkoutLog(log)
        addPendingWorkout(to, log)
      }
    },
    [
      qc,
      applyDietLog,
      applyWorkoutLog,
      removeLogs,
      addPendingFood,
      removeFood,
      addPendingWorkout,
      removeWorkout,
    ]
  )

  /** "Last time", "Best yet" and Trends: a finished workout moved to another day or is gone. */
  const readTrainingAgain = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['training-history'] })
    void qc.invalidateQueries({ queryKey: ['progress'] })
  }, [qc])

  /** A change made on the day Today or Record shows. A move changes two days or more. */
  const handleDayChanged = useCallback(
    ({ date, kind, patched, edited, movedTo = date, tried = [] }: DayChange) => {
      const days = [...new Set([date, movedTo, ...tried])]
      for (const log of [edited ?? []].flat()) showEdited(log, days, movedTo)
      const today = getTodayDate()
      if (!patched) {
        for (const day of days) if (day !== today) invalidateRecordDay(day, kind)
      }
      // "Last time" is kept for the length of a session, and goes by the day.
      if (days.length > 1 && kind !== 'food') readTrainingAgain()
      // Of an earlier day, Today shows only this week's chart (Monday onwards),
      // unless the page is still on that day after midnight.
      const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)?.date
      const monday = addDays(today, -weekdayIndex(today))
      if (days.some((day) => day >= monday || day === shown)) refreshToday()
    },
    [qc, refreshToday, invalidateRecordDay, readTrainingAgain, showEdited]
  )

  /** Every day in Record is drawn against the current targets. */
  const handleTargetsSaved = useCallback(() => {
    refreshToday()
    void qc.invalidateQueries({ queryKey: nutritionRangeKey })
  }, [qc, refreshToday])

  return { refreshToday, handleLogged, handleDayChanged, handleTargetsSaved, readTrainingAgain }
}
