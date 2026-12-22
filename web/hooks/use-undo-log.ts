'use client'

import { deleteDietLog } from '@/app/actions/logFood'
import { deleteWorkoutLog } from '@/app/actions/logWorkout'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { ActionError } from '@/lib/errors'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'

/**
 * Take back everything one sentence or photo became, on the day it is on. True when
 * all of it is gone, and then the caches match. Otherwise the day has to be read.
 */
export function useUndoLog() {
  const { removeLogs } = useDashboardActions()
  const history = useHistoryActions()

  return async (entries: DayEntry[], date: string): Promise<boolean> => {
    const removed = new Set<string>()
    for (const { kind, log } of entries) {
      try {
        const res = await (kind === 'food' ? deleteDietLog(log.id) : deleteWorkoutLog(log.id))
        // Already deleted elsewhere is what Undo wanted too.
        if (!res.success && res.error !== ActionError.RECORD_NOT_FOUND) continue
        removed.add(log.id)
        if (kind === 'food') history.removeFood(date, log.id)
        else history.removeWorkout(date, log.id)
      } catch {
        // Lost request: it may or may not be deleted. The row stays, and the
        // caller's read settles it.
      }
    }
    removeLogs(removed)
    return removed.size === entries.length
  }
}
