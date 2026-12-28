'use client'

import { useState } from 'react'
import type { QuickLogResult } from '@/app/actions/quickLog'
import type { DietLogItem } from '@/app/actions/types'
import type { Feedback } from '@/components/dashboard/log-bar-message'
import type { QuickLogContextValue } from '@/hooks/use-quick-log'
import { ActionError, isDemoLimit } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'
import { takeFailedRequest, takeRequestId } from '@/lib/utils/quick-log-request-id'
import {
  runSafely,
  sendQuickLog,
  startQuickLogAttempt,
  summarizeQuickLogItems,
  trackQuickLogSignedOut,
} from '@/lib/utils/quick-log-submit'

interface LogEntryOptions {
  userId?: string
  /** See `onLogged` in `QuickLogContextValue`. */
  onLogged?: QuickLogContextValue['onLogged']
  /** The page shows the entries itself, in place of a message. */
  onSaved?: (text: string, items: QuickLogResult[]) => void
  /** The entry is on its way. */
  onSent: (text: string) => void
  /** It failed: its words can go back in the bar. */
  onFailed: (text: string, requestId: string) => void
  showFeedback: (feedback: Feedback) => void
  clearFeedback: () => void
}

/**
 * Sends what was typed in the log bar on Today, and shows it in Record's day at once: a
 * `pending: true` placeholder takes its place until the food and workouts it became are there.
 */
export function useLogEntry({
  userId,
  onLogged,
  onSaved,
  onSent,
  onFailed,
  showFeedback,
  clearFeedback,
}: LogEntryOptions) {
  const t = useT()
  const { applyQuickLogItems } = useDashboardActions()
  const history = useHistoryActions()
  const [pendingCount, setPendingCount] = useState(0)

  /** `retryRequestId`: the entry that failed under this id is tried again. */
  const submit = (raw: string, retryRequestId?: string) => {
    const trimmed = raw.trim()
    if (!trimmed) return
    const startedAt = startQuickLogAttempt('home_log_bar')
    if (!userId) {
      trackQuickLogSignedOut('home_log_bar', startedAt)
      showFeedback({ kind: 'error', text: t.logForm.quick.loginFirst })
      return
    }
    const requestId = retryRequestId
      ? takeFailedRequest(userId, retryRequestId)
      : takeRequestId(userId, trimmed)
    if (!requestId) return // already retried from the ⌘K bar

    clearFeedback()
    onSent(trimmed)

    const today = getTodayDate()
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const placeholder: DietLogItem = {
      id: tempId,
      food_name: trimmed,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      logged_at: new Date().toISOString(),
      pending: true,
    }
    history.addPendingFood(today, placeholder)
    setPendingCount((c) => c + 1)

    void (async () => {
      try {
        const outcome = await sendQuickLog({
          userId,
          text: trimmed,
          requestId,
          entryPoint: 'home_log_bar',
          startedAt,
        })
        if (outcome.kind === 'refused' || outcome.kind === 'lost') {
          runSafely('remove placeholder', () => history.removeFood(today, tempId))
          onFailed(trimmed, requestId)
          showFeedback({
            kind: 'error',
            text: tError(t, outcome.error),
            retry: {
              text: trimmed,
              requestId,
              // Without an answer, or when the database gave none, it may be saved.
              byHand:
                outcome.kind === 'refused' && outcome.error !== ActionError.DB_INSERT_FAILED,
              demoOver: isDemoLimit(outcome.error),
            },
          })
          return
        }
        if (outcome.kind === 'nothingToLog') {
          // A question, reminder or plan: drop the placeholder, touch no
          // totals, and say so without an error or a retry.
          runSafely('remove placeholder', () => history.removeFood(today, tempId))
          runSafely('feedback update', () =>
            showFeedback({ kind: 'info', text: t.logForm.quick.nothingToLog })
          )
          return
        }
        // Confirmed save (A4): downstream UI/cache/callback failures must
        // never reclassify this save as failed or restore its request id.
        const { stamp } = outcome
        const dashboardPatched = runSafely('dashboard patch', () =>
          applyQuickLogItems(outcome.items, stamp?.loggedAt)
        )
        const historyPatched = runSafely('history patch', () =>
          history.applyResolvedQuickLog(today, tempId, outcome.items, stamp?.loggedAt)
        )
        if (!historyPatched) {
          runSafely('remove placeholder', () => history.removeFood(today, tempId))
        }
        const exact = dashboardPatched && historyPatched && stamp?.date === today
        runSafely('onLogged callback', () => onLogged?.(exact ? today : undefined))
        if (onSaved && runSafely('result view', () => onSaved(trimmed, outcome.items))) return
        let feedbackText = t.logForm.quick.logged
        runSafely('summary formatting', () => {
          const summary = summarizeQuickLogItems(outcome.items, t)
          if (summary) feedbackText = `${t.logForm.quick.logged} · ${summary}`
        })
        runSafely('feedback update', () => showFeedback({ kind: 'success', text: feedbackText }))
      } finally {
        setPendingCount((c) => Math.max(0, c - 1))
      }
    })()
  }

  return { submit, busy: pendingCount > 0 }
}
