'use client'

import { useEffect, useRef, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import { isDemoLimit } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { useHistoryActions } from '@/lib/queries/history'
import type { DayChange } from '@/lib/queries/log-changes'
import { formatDayLabel } from '@/lib/utils/date'
import { EARLIER_DAY_TIME, resolveLogWhen, type LogWhen } from '@/lib/utils/log-when'
import { takeFailedRequest, takeRequestId } from '@/lib/utils/quick-log-request-id'
import { runSafely, sendQuickLog, startQuickLogAttempt } from '@/lib/utils/quick-log-submit'

/** What became of the last sentence the server took for one day. */
export interface DayLogFeedback {
  text: string
  /** The entries it became; none when there was nothing to log. */
  ids: string[]
}

/** A sentence that was not logged. It stays until it is sent again or dismissed. */
export interface FailedSentence {
  sentence: string
  reason: string
  requestId: string
  /** A guest has no AI actions left: signing up is the way on. */
  demoOver: boolean
}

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
  const [failures, setFailures] = useState<Record<string, FailedSentence[]>>({})
  const [sending, setSending] = useState<Record<string, number>>({})

  const text = draft.failedOn && draft.failedOn !== date ? '' : draft.text
  const time = times[date] ?? EARLIER_DAY_TIME
  const when = resolveLogWhen({ date, time })

  const onScreen = useRef<string | null>(null)
  useEffect(() => {
    onScreen.current = visible ? date : null
  }, [visible, date])

  const dropFailure = (day: string, requestId: string) =>
    setFailures((old) => ({
      ...old,
      [day]: (old[day] ?? []).filter((failure) => failure.requestId !== requestId),
    }))

  const send = async (sentence: string, chosen: LogWhen, loggedAt: string, requestId: string) => {
    if (!userId) return
    const day = chosen.date
    const dayLabel = formatDayLabel(day, t.common.locale)
    const startedAt = startQuickLogAttempt('record_day_bar')
    setFeedback((old) => without(old, day))
    dropFailure(day, requestId)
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
    // Kept for the day either way; a message says it when that day is not on screen.
    const sayElsewhere = (message: Parameters<typeof toast>[0]) => {
      if (onScreen.current !== day) toast(message)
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
        const reason = outcome.kind === 'refused' ? tError(t, outcome.error) : t.entryTime.lost
        if (onScreen.current === day) {
          setDraft((old) => (old.text.trim() ? old : { text: sentence, failedOn: day }))
        }
        setFailures((old) => ({
          ...old,
          [day]: [
            { sentence, reason, requestId, demoOver: isDemoLimit(outcome.error) },
            ...(old[day] ?? []),
          ],
        }))
        sayElsewhere({
          variant: 'destructive',
          title: t.entryTime.notLogged(dayLabel),
          description: `${reason} ${t.entryTime.retryInRecord}`,
        })
        // It may have been stored all the same.
        if (outcome.kind === 'lost') onDayChanged?.({ date: day, kind: 'both', patched: false })
        return
      }
      if (outcome.kind === 'nothingToLog') {
        dropPlaceholder()
        const nothing = t.logForm.quick.nothingToLog
        setFeedback((old) => ({ ...old, [day]: { text: nothing, ids: [] } }))
        sayElsewhere({ title: nothing, description: sentence })
        return
      }
      // Stored. Nothing that goes wrong from here on may make it look failed.
      const { items, stamp } = outcome
      const ids = items.map((item) => item.id)
      // Without a stamp the rows are those of an earlier try, with the time chosen
      // then, and have to be read.
      const patched =
        !!stamp &&
        runSafely('history patch', () =>
          history.applyResolvedQuickLog(day, tempId, items, stamp.loggedAt)
        )
      if (!patched) dropPlaceholder()
      runSafely('mark entries', () => onEstimated?.(ids))
      runSafely('day changed', () => onDayChanged?.({ date: day, kind: 'both', patched }))
      const done = t.entryTime.logged(dayLabel)
      setFeedback((old) => ({
        ...old,
        [day]: { text: stamp ? done : t.entryTime.loggedBefore, ids },
      }))
      sayElsewhere({ title: done, description: sentence })
    } finally {
      setSending((old) => ({ ...old, [day]: Math.max(0, (old[day] ?? 0) - 1) }))
    }
  }

  const failed = failures[date] ?? []

  return {
    text,
    setText: (next: string) => setDraft({ text: next }),
    time,
    setTime: (next: string) => setTimes((old) => ({ ...old, [date]: next })),
    /** Why the chosen time cannot be used. */
    problem: when.ok ? null : when.error,
    feedback: feedback[date],
    failed,
    clearFeedback: () => setFeedback((old) => without(old, date)),
    busy: (sending[date] ?? 0) > 0,

    submit: () => {
      const sentence = text.trim()
      if (!sentence || !userId || !when.ok) return
      // The same words again are a retry however long ago they failed.
      const again = failed.find((failure) => failure.sentence === sentence)
      const requestId = again
        ? takeFailedRequest(userId, again.requestId)
        : takeRequestId(userId, sentence, date)
      if (requestId) void send(sentence, { date, time }, when.loggedAt, requestId)
    },

    /** Send a failed sentence again, at the time the field shows now. */
    retry: ({ sentence, requestId }: FailedSentence) => {
      if (!userId || !when.ok || !takeFailedRequest(userId, requestId)) return
      void send(sentence, { date, time }, when.loggedAt, requestId)
    },

    dismiss: ({ sentence, requestId }: FailedSentence) => {
      dropFailure(date, requestId)
      setDraft((old) => (old.failedOn && old.text.trim() === sentence ? { text: '' } : old))
    },
  }
}
