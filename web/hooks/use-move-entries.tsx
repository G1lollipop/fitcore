'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { NutritionDayData } from '@/app/actions/history'
import { updateWorkoutLog } from '@/app/actions/logWorkout'
import type { WorkoutLogItem } from '@/app/actions/types'
import { updateDietLog } from '@/app/actions/updateDietLog'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { trackLoggingEvent } from '@/lib/analytics/logging-events'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { nutritionKey, workoutsKey } from '@/lib/queries/history'
import { useLogChanges } from '@/lib/queries/log-changes'
import { addDays, formatClock, formatDayLabel } from '@/lib/utils/date'
import { resolveLogWhen, withinMinute, type LogMove, type LogWhen } from '@/lib/utils/log-when'
import { pendingSave, trackSave } from '@/lib/utils/pending-saves'
import { isUnanswered, settle } from '@/lib/utils/settle'

/** As long as after a delete: this one has to be read and acted on too. */
const UNDO_MS = 10_000

/** Moving to the same day and time twice is harmless, so a lost answer is asked for once more. */
async function send({ kind, log }: DayEntry, move: LogMove) {
  const ask = () =>
    settle(kind === 'food' ? updateDietLog(log.id, log, move) : updateWorkoutLog(log.id, log, move))
  const first = await ask()
  return isUnanswered(first) ? ask() : first
}

/**
 * Moves entries to the day before with the editors' own save, and offers to put
 * them back. Both days change on screen once the answers are in, and are read again.
 * Use it where it stays mounted: the entries' own list loses them.
 */
export function useMoveEntries() {
  const t = useT()
  const text = t.dashboard.pastDay
  const { toast } = useToast()
  const qc = useQueryClient()
  const { handleDayChanged } = useLogChanges()
  const [moving, setMoving] = useState(false)
  const running = useRef(false)

  // The Undo and the caches belong to the user whose page this is.
  const mounted = useRef(false)
  const dismissUndo = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      dismissUndo.current?.()
    }
  }, [])

  /** The entry with the values it has now: an amount or a name may have changed since. */
  const latest = (entry: DayEntry, date: string): DayEntry => {
    if (entry.kind === 'food') {
      const logs = qc.getQueryData<NutritionDayData>(nutritionKey(date))?.dietLogs
      return { kind: 'food', log: logs?.find(({ id }) => id === entry.log.id) ?? entry.log }
    }
    const logs = qc.getQueryData<WorkoutLogItem[]>(workoutsKey(date))
    return { kind: 'workout', log: logs?.find(({ id }) => id === entry.log.id) ?? entry.log }
  }

  /** Returns the entries that were moved, and why another one was not. */
  const run = async (
    entries: DayEntry[],
    from: string,
    to: string,
    timeOf: (entry: DayEntry) => string
  ) => {
    running.current = true
    setMoving(true)
    const work = async () => {
      const moved: DayEntry[] = []
      let error: string | undefined
      for (const entry of entries) {
        const now = latest(entry, from)
        const when: LogWhen = {
          date: to,
          time: timeOf(entry),
          within: withinMinute(now.log.logged_at),
        }
        const resolved = resolveLogWhen(when)
        const answer = resolved.ok
          ? await send(now, { ...when, from })
          : { success: false, error: resolved.error }
        if (resolved.ok && answer.success) {
          moved.push({ ...now, log: { ...now.log, logged_at: resolved.loggedAt } } as DayEntry)
        } else error ??= answer.error ? tError(t, answer.error) : t.nutrition.tryLater
      }
      return { moved, error }
    }
    // An amount still being saved goes first, and a delete or an edit made meanwhile waits.
    const earlier = Promise.all(entries.map(({ log }) => pendingSave(log.id)))
    const result = earlier.then(work)
    const done = result.then(() => {})
    for (const { log } of entries) void trackSave(log.id, done)
    const { moved, error } = await result

    const kinds = new Set(entries.map(({ kind }) => kind))
    handleDayChanged({
      date: from,
      kind: kinds.size > 1 ? 'both' : [...kinds][0]!,
      patched: false,
      edited: mounted.current ? moved.map(({ log }) => log) : undefined,
      movedTo: to,
    })
    running.current = false
    setMoving(false)
    return { moved, error }
  }

  const names = (entries: DayEntry[]) => (
    <bdi className="line-clamp-2 wrap-anywhere">
      {entries.map((e) => (e.kind === 'food' ? e.log.food_name : e.log.workout_name)).join(', ')}
    </bdi>
  )

  const putBack = async (
    moved: DayEntry[],
    from: string,
    to: string,
    times: Map<string, string>
  ) => {
    const { moved: back, error } = await run(moved, from, to, ({ log }) => times.get(log.id)!)
    if (!mounted.current) return
    if (error) toast({ variant: 'destructive', title: text.undoFailed, description: error })
    else toast({ title: text.movedBack, description: names(back) })
  }

  /** Move entries of `from` to the day before it, at `time`. */
  const moveToDayBefore = async (entries: DayEntry[], from: string, time: string) => {
    if (running.current || entries.length === 0) return
    const to = addDays(from, -1)
    const times = new Map(entries.map(({ log }) => [log.id, formatClock(log.logged_at)]))
    const { moved, error } = await run(entries, from, to, () => time)
    for (const { kind } of moved) {
      trackLoggingEvent('FitCore Logging Correction', {
        source: 'text',
        entry_point: 'quick_log_result',
        changed_field_count: 1,
        log_type: kind,
      })
    }
    if (!mounted.current) return
    const { dismiss } = toast({
      ...(error
        ? { variant: 'destructive' as const, title: text.moveFailed, description: error }
        : {
            title: t.entryTime.movedTo(formatDayLabel(to, t.common.locale)),
            description: names(moved),
          }),
      duration: UNDO_MS,
      action:
        moved.length > 0 ? (
          <ToastAction
            altText={text.undoAlt}
            onClick={() => {
              if (!running.current) void putBack(moved, to, from, times)
            }}
          >
            {t.dashboard.result.undo}
          </ToastAction>
        ) : undefined,
    })
    dismissUndo.current = dismiss
  }

  return { moveToDayBefore, moving }
}
