'use client'

import {
  quickLog,
  type QuickLogResponse,
  type QuickLogResult,
  type QuickLogStamp,
} from '@/app/actions/quickLog'
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events'
import type { Dictionary } from '@/lib/i18n'
import { getTodayDate } from '@/lib/utils/date'
import type { LogWhen } from '@/lib/utils/log-when'
import { forgetOpenQuickLog, rememberOpenQuickLog } from '@/lib/utils/open-quick-logs'
import { rememberFailedRequest } from '@/lib/utils/quick-log-request-id'
import { unansweredError, type Unanswered } from '@/lib/utils/settle'

export type QuickLogEntryPoint = 'home_log_bar' | 'floating_quick_log' | 'record_day_bar'

export type QuickLogOutcome =
  | { kind: 'saved'; items: QuickLogResult[]; stamp?: QuickLogStamp }
  | { kind: 'nothingToLog' }
  | { kind: 'refused'; error: string }
  | { kind: 'lost'; error: Unanswered['error'] }

/**
 * Run a non-transport step (telemetry, cache patch, callback, toast/feedback
 * update, summary formatting) without ever throwing back into transport error
 * handling. After a confirmed save, downstream failures must never reclassify
 * the entry as failed or restore a consumed request id.
 */
export function runSafely(label: string, fn: () => void): boolean {
  try {
    fn()
    return true
  } catch (err) {
    console.error(`[quick-log] ${label} failed:`, err)
    return false
  }
}

export function startQuickLogAttempt(entryPoint: QuickLogEntryPoint): number {
  let startedAt = 0
  runSafely('attempt telemetry', () => {
    startedAt = performance.now()
    trackLoggingEvent('FitCore Logging Attempt', {
      source: 'text',
      entry_point: entryPoint,
    })
  })
  return startedAt
}

export function trackQuickLogSignedOut(
  entryPoint: QuickLogEntryPoint,
  startedAt: number
): void {
  runSafely('signed-out telemetry', () => {
    trackLoggingEvent('FitCore Logging Failed', {
      source: 'text',
      entry_point: entryPoint,
      failure_reason: 'authentication_required',
      elapsed_ms: elapsedLoggingMs(startedAt),
    })
  })
}

/**
 * Send one Quick Log request, record retry eligibility only on transport loss
 * or explicit server refusal, and emit exactly one outcome telemetry event.
 *
 * Once the server confirms `success: true` (saved or `nothingToLog`), the
 * consumed `requestId` is never re-added to the failed-request list — even if
 * telemetry throws.
 */
export async function sendQuickLog(params: {
  userId: string
  text: string
  requestId: string
  entryPoint: QuickLogEntryPoint
  startedAt: number
  /** The day and time chosen for a forgotten entry; without it, now. */
  when?: LogWhen
}): Promise<QuickLogOutcome> {
  const { userId, text, requestId, entryPoint, startedAt, when } = params
  let res: QuickLogResponse
  // Forgotten once there is an answer; without one it may still be stored.
  runSafely('remember request', () =>
    rememberOpenQuickLog({
      userId,
      requestId,
      date: when?.date ?? getTodayDate(),
      sentAt: Date.now(),
    })
  )
  try {
    res = await (when ? quickLog(text, requestId, when) : quickLog(text, requestId))
  } catch (err) {
    rememberFailedRequest(userId, text, requestId, when?.date)
    runSafely('failure telemetry', () => {
      trackLoggingEvent('FitCore Logging Failed', {
        source: 'text',
        entry_point: entryPoint,
        failure_reason: 'request_failed',
        elapsed_ms: elapsedLoggingMs(startedAt),
      })
    })
    return { kind: 'lost', error: unansweredError(err) }
  }
  runSafely('forget request', () => forgetOpenQuickLog(requestId))

  if (!res.success) {
    rememberFailedRequest(userId, text, requestId, when?.date)
    runSafely('refusal telemetry', () => {
      trackLoggingEvent('FitCore Logging Failed', {
        source: 'text',
        entry_point: entryPoint,
        failure_reason: 'request_failed',
        elapsed_ms: elapsedLoggingMs(startedAt),
      })
    })
    return { kind: 'refused', error: res.error }
  }

  if (res.nothingToLog) {
    runSafely('nothing-to-log telemetry', () => {
      trackLoggingEvent('FitCore Logging Nothing To Log', {
        source: 'text',
        entry_point: entryPoint,
        elapsed_ms: elapsedLoggingMs(startedAt),
      })
    })
    return { kind: 'nothingToLog' }
  }

  runSafely('completion telemetry', () => {
    trackLoggingEvent('FitCore Logging Completed', {
      source: 'text',
      entry_point: entryPoint,
      elapsed_ms: elapsedLoggingMs(startedAt),
      item_count: res.items.length,
    })
  })
  return { kind: 'saved', items: res.items, stamp: res.stamp }
}

/** Format parsed items without a leading "Logged ·" prefix. */
export function summarizeQuickLogItems(items: QuickLogResult[], t: Dictionary): string {
  const parts: string[] = []
  const foods = items.filter(
    (i): i is Extract<QuickLogResult, { kind: 'food' }> => i.kind === 'food'
  )
  const workouts = items.filter(
    (i): i is Extract<QuickLogResult, { kind: 'workout' }> => i.kind === 'workout'
  )
  if (foods.length) {
    const total = foods.reduce((acc, f) => acc + f.calories, 0)
    parts.push(t.logForm.quick.summaryFood(foods.length, total))
  }
  if (workouts.length) {
    const total = workouts.reduce((acc, w) => acc + w.caloriesBurned, 0)
    parts.push(t.logForm.quick.summaryWorkout(workouts.length, total))
  }
  return parts.join(' · ')
}
