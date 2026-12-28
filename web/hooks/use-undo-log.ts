'use client'

import { useState } from 'react'
import { deleteDietLog } from '@/app/actions/food-log'
import { deleteWorkoutLog } from '@/app/actions/workout-log'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { useT } from '@/lib/i18n/provider'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'
import { pendingSave } from '@/lib/utils/pending-saves'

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

/** The Undo of a result on Today. `takeBack` answers whether everything is gone. */
export function useTakeBack(
  entries: DayEntry[],
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
) {
  const t = useT()
  const { toast } = useToast()
  const undoLog = useUndoLog()
  const [undoing, setUndoing] = useState(false)

  const takeBack = async () => {
    setUndoing(true)
    // Or a correction still being saved would find its entry gone.
    await Promise.all(entries.map((entry) => pendingSave(entry.log.id)))
    const today = getTodayDate()
    const gone = await undoLog(entries, today)
    onChanged(gone ? today : undefined)
    setUndoing(false)
    if (!gone) {
      toast({
        variant: 'destructive',
        title: t.dashboard.result.undoFailed,
        description: t.nutrition.tryLater,
      })
    }
    return gone
  }
  return { undoing, takeBack }
}
