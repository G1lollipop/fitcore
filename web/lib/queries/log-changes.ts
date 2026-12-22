'use client'

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { addDays, getTodayDate, toLocalDateStr, weekdayIndex } from '@/lib/utils/date'
import { DASHBOARD_KEY, useDashboardActions } from './dashboard'
import { nutritionRangeKey, useHistoryActions } from './history'

/** One entry added, edited or deleted on a day shown in Record. */
export interface DayChange {
  date: string
  kind: 'food' | 'workout'
  /** Record's caches already hold the result, exactly as the server stored it. */
  patched: boolean
  /** An edited food as it is now stored. */
  food?: DietLogItem
}

/**
 * What to read again after a save. Server actions run one at a time, so every
 * read here delays the next log: each handler asks only for what the caches do
 * not already hold. A dashboard read also brings Record's copy of today up to
 * date (see `useDashboardData`).
 */
export function useLogChanges() {
  const qc = useQueryClient()
  const { invalidate: refreshToday, applyDietLog } = useDashboardActions()
  const { invalidateDate, invalidateRecordDay, addPendingFood } = useHistoryActions()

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
   * Show an edited food everywhere at once. The read that follows takes a moment,
   * and until then nothing may work from the old values and save them again.
   */
  const showEditedFood = useCallback(
    (food: DietLogItem) => {
      const date = toLocalDateStr(new Date(food.logged_at))
      if (qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)?.date === date) applyDietLog(food)
      addPendingFood(date, food)
    },
    [qc, applyDietLog, addPendingFood]
  )

  /** A change made in Record, on today or an earlier day. */
  const handleDayChanged = useCallback(
    ({ date, kind, patched, food }: DayChange) => {
      if (food) showEditedFood(food)
      const today = getTodayDate()
      if (date === today) {
        refreshToday()
        return
      }
      if (!patched) invalidateRecordDay(date, kind)
      // Of an earlier day, Today shows only this week's chart (Monday onwards).
      if (date >= addDays(today, -weekdayIndex(today))) refreshToday()
    },
    [refreshToday, invalidateRecordDay, showEditedFood]
  )

  /** Every day in Record is drawn against the current targets. */
  const handleTargetsSaved = useCallback(() => {
    refreshToday()
    void qc.invalidateQueries({ queryKey: nutritionRangeKey })
  }, [qc, refreshToday])

  return { refreshToday, showEditedFood, handleLogged, handleDayChanged, handleTargetsSaved }
}
