'use client'

import { useEffect, useRef, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { useHistoryActions } from '@/lib/queries/history'
import type { DayChange } from '@/lib/queries/log-changes'
import { formatDayLabel } from '@/lib/utils/date'
import { EARLIER_DAY_TIME, resolveLogWhen, type LogWhen } from '@/lib/utils/log-when'
import { takeFailedRequest, takeRequestId } from '@/lib/utils/quick-log-request-id'
import { runSafely, sendQuickLog, startQuickLogAttempt } from '@/lib/utils/quick-log-submit'

/** How the last sentence for one day went. */
export type DayLogFeedback =
  | { kind: 'success'; text: string; ids: string[] }
  | { kind: 'info'; text: string }
  | { kind: 'error'; text: string; failed: { text: string; time: string; requestId: string } }

interface DayLogOptions {
  userId?: string
  /** The day on screen. */
  date: string
  /** Whether Record itself is on screen. */
  visible: boolean
  /** The entries a sentence became: unchecked estimates. */
  onEstimated?: (ids: string[]) => void
  onDayChanged?: (change: DayChange) => void
}

export type DayLog = ReturnType<typeof useDayLog>

const without = <T>(days: Record<string, T>, day: string) =>
  Object.fromEntries(Object.entries(days).filter(([key]) => key !== day))

/**
 * Logging a sentence to an earlier day in Record. A sentence belongs to the day that
 * was on screen when it was sent. The user may turn to another day before the answer
 * is there, so times and outcomes are kept by day.
 */
export function useDayLog({ userId, date, visible, onEstimated, onDayChanged }: DayLogOptions) {
  const t = useT()
  const { toast } = useToast()
  const history = useHistoryActions()

  /** `failedOn`: the text was put back after it failed on that day, and shows only there. */
  const [draft, setDraft] = useState<{ text: string; failedOn?: string }>({ text: '' })
  const [times, setTimes] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState<Record<string, DayLogFeedback>>({})
  const [sending, setSending] = useState<Record<string, number>>({})

  const text = draft.failedOn && draft.failedOn !== date ? '' : draft.text
  const time = times[date] ?? EARLIER_DAY_TIME
  const when = resolveLogWhen({ date, time })

  const onScreen = useRef<string | null>(null)
  useEffect(() => {
    onScreen.current = visible ? date : null
  }, [visible, date])

  const send = async (
    sentence: string,
    chosen: LogWhen,
    loggedAt: string,
    requestId: string,
    /** An earlier try may have been stored with another time than this one's. */
    timeMayDiffer: boolean
  ) => {
    if (!userId) return
    const day = chosen.date
    const dayLabel = formatDayLabel(day, t.common.locale)
    const startedAt = startQuickLogAttempt('record_day_bar')
    setFeedback((old) => without(old, day))
    setDraft((old) => (old.text.trim() === sentence ? { text: '' } : old))
    setSending((old) => ({ ...old, [day]: (old[day] ?? 0) + 1 }))

    const tempId = `pending-${requestId}`
    history.addPendingFood(day, {
      id: tempId,
      food_name: sentence,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      logged_at: loggedAt,
      pending: true,
    })
    const dropPlaceholder = () =>
      runSafely('remove placeholder', () => history.removeFood(day, tempId))
    const say = (next: DayLogFeedback, title: string, description?: string) => {
      if (next.kind === 'error' || onScreen.current === day) {
        setFeedback((old) => ({ ...old, [day]: next }))
      }
      if (onScreen.current !== day) {
        toast({ title, description, ...(next.kind === 'error' && { variant: 'destructive' }) })
      }
    }

    try {
      const outcome = await sendQuickLog({
        userId,
        text: sentence,
        requestId,
        entryPoint: 'record_day_bar',
        startedAt,
        when: chosen,
      })
      if (outcome.kind === 'refused' || outcome.kind === 'lost') {
        dropPlaceholder()
        const reason =
          outcome.kind === 'refused' ? tError(t, outcome.error) : t.entryTime.lost
        if (onScreen.current === day) {
          setDraft((old) => (old.text.trim() ? old : { text: sentence, failedOn: day }))
        }
        say(
          { kind: 'error', text: reason, failed: { text: sentence, time: chosen.time, requestId } },
          t.entryTime.notLogged(dayLabel),
          `${reason} ${t.entryTime.retryInRecord}`
        )
        // It may have been stored all the same.
        if (outcome.kind === 'lost') onDayChanged?.({ date: day, kind: 'both', patched: false })
        return
      }
      if (outcome.kind === 'nothingToLog') {
        dropPlaceholder()
        const nothing = t.logForm.quick.nothingToLog
        say({ kind: 'info', text: nothing }, nothing, sentence)
        return
      }
      // Stored. Nothing that goes wrong from here on may make it look failed.
      const { items, stamp } = outcome
      const ids = items.map((item) => item.id)
      // Without a stamp the rows are those of an earlier try, and have to be read.
      const patched =
        !!stamp &&
        runSafely('history patch', () =>
          history.applyResolvedQuickLog(day, tempId, items, stamp.loggedAt)
        )
      if (!patched) dropPlaceholder()
      runSafely('mark entries', () => onEstimated?.(ids))
      runSafely('day changed', () => onDayChanged?.({ date: day, kind: 'both', patched }))
      const done = t.entryTime.logged(dayLabel)
      say(
        { kind: 'success', text: !stamp && timeMayDiffer ? t.entryTime.loggedBefore : done, ids },
        done,
        sentence
      )
    } finally {
      setSending((old) => ({ ...old, [day]: Math.max(0, (old[day] ?? 0) - 1) }))
    }
  }

  const shown = feedback[date]

  return {
    text,
    setText: (next: string) => setDraft({ text: next }),
    time,
    setTime: (next: string) => setTimes((old) => ({ ...old, [date]: next })),
    /** Why the chosen time cannot be used. */
    problem: when.ok ? null : when.error,
    feedback: shown,
    clearFeedback: () => setFeedback((old) => without(old, date)),
    busy: (sending[date] ?? 0) > 0,

    submit: () => {
      const sentence = text.trim()
      if (!sentence || !userId || !when.ok) return
      // The same words again are a retry however long ago they failed.
      const failed =
        shown?.kind === 'error' && shown.failed.text === sentence ? shown.failed : undefined
      const requestId = failed
        ? takeFailedRequest(userId, failed.requestId)
        : takeRequestId(userId, sentence, date)
      if (!requestId) return
      void send(
        sentence,
        { date, time },
        when.loggedAt,
        requestId,
        !!failed && failed.time !== time
      )
    },

    /** Send what failed again as it was, with the time it had. */
    retry: () => {
      if (!userId || shown?.kind !== 'error') return
      const { text: sentence, time: failedTime, requestId } = shown.failed
      const failedWhen = resolveLogWhen({ date, time: failedTime })
      if (!failedWhen.ok || !takeFailedRequest(userId, requestId)) return
      void send(sentence, { date, time: failedTime }, failedWhen.loggedAt, requestId, false)
    },
  }
}
