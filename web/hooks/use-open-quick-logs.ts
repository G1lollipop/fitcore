'use client'

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard-key'
import { useHistoryActions } from '@/lib/queries/history'
import { getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import { openQuickLogs, READ_AGAIN_AT_MS } from '@/lib/utils/open-quick-logs'

/**
 * After a reload while a sentence was being read, its day is read again a few times,
 * until the server must be done. A new entry does not end it: it can be another food.
 */
export function useOpenQuickLogs(userId: string) {
  const qc = useQueryClient()
  const { invalidateRecordDay } = useHistoryActions()
  useEffect(() => {
    const timers = openQuickLogs(userId).flatMap((log) => {
      const forItsOwnDay = log.date === toLocalDateStr(new Date(log.sentAt))
      return READ_AGAIN_AT_MS.map((at) => [at, log.sentAt + at - Date.now()] as const)
        .filter(([, wait]) => wait > 0)
        .map(([at, wait]) =>
          setTimeout(() => {
            if (log.date === getTodayDate()) {
              void qc.refetchQueries({ queryKey: DASHBOARD_KEY })
            } else if (!forItsOwnDay || at === READ_AGAIN_AT_MS.at(-1)) {
              // Sent just before midnight, its day is in Record by now: once, at the end.
              invalidateRecordDay(log.date, 'both')
            }
          }, wait)
        )
    })
    return () => timers.forEach(clearTimeout)
  }, [qc, userId, invalidateRecordDay])
}
