'use client'

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DashboardData } from '@/app/actions/types'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard-key'
import { useHistoryActions } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'
import {
  forgetOpenQuickLog,
  openQuickLogs,
  READ_AGAIN_AT_MS,
  type OpenQuickLog,
} from '@/lib/utils/open-quick-logs'

/**
 * After a reload while a sentence was being read, its day is read again a few times,
 * until the entry is there or the server must be done.
 */
export function useOpenQuickLogs(userId: string) {
  const qc = useQueryClient()
  const { invalidateRecordDay } = useHistoryActions()
  useEffect(() => {
    const ids = () => {
      const today = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)?.today
      return [...(today?.diet_logs ?? []), ...(today?.workout_logs ?? [])].map((log) => log.id)
    }
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const readAgain = async (log: OpenQuickLog, mine: ReturnType<typeof setTimeout>[]) => {
      if (log.date !== getTodayDate()) return invalidateRecordDay(log.date, 'both')
      const before = new Set(ids())
      await qc.refetchQueries({ queryKey: DASHBOARD_KEY })
      if (ids().every((id) => before.has(id))) return
      mine.forEach(clearTimeout)
      forgetOpenQuickLog(log.requestId)
    }
    for (const log of openQuickLogs(userId)) {
      const mine: ReturnType<typeof setTimeout>[] = []
      for (const at of READ_AGAIN_AT_MS) {
        const wait = log.sentAt + at - Date.now()
        if (wait > 0) mine.push(setTimeout(() => void readAgain(log, mine), wait))
      }
      mine.forEach((timer) => timers.add(timer))
    }
    return () => timers.forEach(clearTimeout)
  }, [qc, userId, invalidateRecordDay])
}
