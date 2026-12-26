'use client'

import { useState } from 'react'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { formatClock, getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import { EARLIER_DAY_TIME, resolveLogWhen, withinMinute, type LogMove, type LogWhen } from '@/lib/utils/log-when'

/** The day an entry was on, and the one it is on now. */
export interface EntryDays {
  from: string
  to: string
  /** Days sent in saves that were not confirmed: the entry may have been on them since. */
  tried?: string[]
}

interface WhenState extends LogWhen {
  /** What the form opened with. */
  opened: LogWhen
  /** The stored time of an entry being edited, down to the second. */
  storedAt?: string
  /** The days sent in saves that were not confirmed. */
  tried: string[]
}

const now = (): LogWhen => ({ date: getTodayDate(), time: formatClock() })

/**
 * The day and time in an entry's form. They are sent only when they were chosen:
 * saving another field leaves the stored time as it is, and a new entry for today
 * gets the moment it is saved. A new entry for an earlier day has no such moment,
 * so the time shown is always sent. So is it once a chosen one was not confirmed: it may
 * be stored, and choosing the old one again has to put it back.
 */
export function useEntryWhen() {
  const [state, setState] = useState<WhenState>(() => {
    const opened = now()
    return { ...opened, opened, tried: [] }
  })
  const { date, time, opened, storedAt, tried } = state
  const changed = date !== opened.date || time !== opened.time
  const isChosen = changed || tried.length > 0 || (!storedAt && date < getTodayDate())
  // Only another day: it keeps its place among the entries of the same minute.
  const within = storedAt && time === opened.time ? { within: withinMinute(storedAt) } : {}
  const resolved = isChosen ? resolveLogWhen({ date, time, ...within }) : null

  return {
    date,
    time,
    /** Call as the form opens. `storedAt` is the time of an entry being edited. */
    start: (storedAt?: string, day?: string) => {
      const next = storedAt
        ? { date: day ?? toLocalDateStr(new Date(storedAt)), time: formatClock(storedAt) }
        : !day || day >= getTodayDate()
          ? now()
          : { date: day, time: EARLIER_DAY_TIME }
      setState({ ...next, opened: next, storedAt, tried: [] })
    },
    /** Call when a save with what is chosen now may or may not have been stored. */
    unconfirmed: () => {
      if (resolved?.ok) setState((old) => ({ ...old, tried: [...new Set([...old.tried, date])] }))
    },
    set: (part: Partial<LogWhen>) => setState((old) => ({ ...old, ...part })),
    /** What to send, when the time is not simply left alone. */
    chosen: resolved?.ok ? ({ date, time, ...within, from: opened.date } satisfies LogMove) : undefined,
    /** Why it cannot be saved like this. */
    problem: resolved && !resolved.ok ? resolved.error : null,
    /** The time the entry has once it is saved. */
    loggedAt: resolved?.ok ? resolved.loggedAt : (storedAt ?? new Date().toISOString()),
    days: { from: opened.date, to: date, ...(tried.length > 0 && { tried }) } satisfies EntryDays,
    moved: date !== opened.date,
  }
}

/** iOS centres the value of these and gives them a width of their own. */
const PICKER = 'px-2 font-bold [&::-webkit-date-and-time-value]:text-left'

export function WhenFields({
  when,
  withDay,
  disabled,
}: {
  when: ReturnType<typeof useEntryWhen>
  /** Without it only the time can be chosen. */
  withDay: boolean
  disabled?: boolean
}) {
  const t = useT()
  const today = getTodayDate()
  return (
    <div>
      <div className={cn('grid gap-2', withDay && 'grid-cols-[11fr_10fr]')}>
        {withDay && (
          <Field label={t.entryTime.day}>
            <Input
              type="date"
              value={when.date}
              max={today}
              onChange={(e) => when.set({ date: e.target.value })}
              disabled={disabled}
              aria-invalid={when.problem !== null}
              className={PICKER}
            />
          </Field>
        )}
        <Field label={t.entryTime.time}>
          <Input
            type="time"
            value={when.time}
            onChange={(e) => when.set({ time: e.target.value })}
            disabled={disabled}
            aria-invalid={when.problem !== null}
            className={PICKER}
          />
        </Field>
      </div>
      {when.problem && (
        <p role="alert" className="pt-1.5 text-[13px] font-medium text-destructive">
          {tError(t, when.problem)}
        </p>
      )}
    </div>
  )
}
