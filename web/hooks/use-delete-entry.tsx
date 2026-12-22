'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { deleteDietLog, restoreDietLog } from '@/app/actions/logFood'
import { deleteWorkoutLog, restoreWorkoutLog } from '@/app/actions/logWorkout'
import type { DashboardData, DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { isTrainingSession } from '@/lib/metrics/training-session'
import { DASHBOARD_KEY, useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { useLogChanges } from '@/lib/queries/log-changes'
import { pendingSave } from '@/lib/utils/pending-saves'
import { isUnanswered, settle, type Unanswered } from '@/lib/utils/settle'

/** Longer than other messages: this one has to be read and acted on. */
const UNDO_MS = 10_000

type Stored = { success: boolean; data?: DietLogItem | WorkoutLogItem; error?: string }
type Answer = Stored | Unanswered

/**
 * What was asked for last, by entry. Outside the component, because an Undo may
 * be tapped after the list it came from is gone, and because the same entry can
 * be deleted from several places. An answer changes the page only while its own
 * step is still the last one.
 */
interface Step {
  kind: 'delete' | 'restore'
  answer: Promise<Answer>
}
const steps = new Map<string, Step>()

/** Every request here is safe to repeat, so one without an answer is sent once more. */
async function ask(action: () => Promise<Stored>): Promise<Answer> {
  const first = await settle(action())
  return isUnanswered(first) ? settle(action()) : first
}

/** Record a step whose request waits until the one before it is answered. */
function begin(id: string, kind: Step['kind'], request: () => Promise<Answer>): Step {
  const before = steps.get(id)?.answer
  const step = { kind, answer: before ? before.then(request) : request() }
  steps.set(id, step)
  return step
}

/** False when another step for the entry has begun since. */
function finish(id: string, step: Step): boolean {
  if (steps.get(id) !== step) return false
  steps.delete(id)
  return true
}

const nameOf = (entry: DayEntry) =>
  entry.kind === 'food' ? entry.log.food_name : entry.log.workout_name

/** The same entry with the values the server had, if it sent them. */
const withStored = (entry: DayEntry, data: Answer | undefined): DayEntry =>
  data && 'data' in data && data.data ? ({ ...entry, log: data.data } as DayEntry) : entry

/**
 * Deleting an entry, the same way from every list and editor. The entry goes at
 * once and really is deleted; Undo stores it again under the same id. (Holding
 * the delete back until Undo runs out would leave the entry there whenever the
 * app is closed first.)
 *
 * A workout trained in the app loses its sets with it, which Undo could not
 * bring back, so that one is confirmed first and has no Undo.
 *
 * Render `confirmDialog` next to whatever calls `deleteEntry`.
 */
export function useDeleteEntry() {
  const t = useT()
  const text = t.deleteEntry
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog, applyWorkoutLog, removeLogs } = useDashboardActions()
  const history = useHistoryActions()
  const { handleDayChanged } = useLogChanges()
  const [asking, setAsking] = useState<{
    entry: DayEntry
    date: string
    onDelete?: () => void
  } | null>(null)

  const todayShows = (date: string) => {
    const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
    return !!shown?.today && shown.date === date
  }

  const hide = ({ kind, log }: DayEntry, date: string) => {
    removeLogs(new Set([log.id]))
    if (kind === 'food') history.removeFood(date, log.id)
    else history.removeWorkout(date, log.id)
  }
  const show = (entry: DayEntry, date: string) => {
    if (entry.kind === 'food') {
      if (todayShows(date)) applyDietLog(entry.log)
      history.addPendingFood(date, entry.log)
    } else {
      if (todayShows(date)) applyWorkoutLog(entry.log)
      history.addPendingWorkout(date, entry.log)
    }
  }
  /** The caches hold the result. Only the week's chart may still need a read. */
  const settled = (entry: DayEntry, date: string) => {
    if (!todayShows(date)) handleDayChanged({ date, kind: entry.kind, patched: true })
  }
  /** Nobody knows whether it happened: read the day. */
  const readAgain = (entry: DayEntry, date: string) =>
    handleDayChanged({ date, kind: entry.kind, patched: false })

  const summary = (entry: DayEntry, reason?: string) => (
    <>
      <bdi className="line-clamp-2 wrap-anywhere">{nameOf(entry)}</bdi>
      {reason && <span className="block">{reason}</span>}
    </>
  )

  const restore = async (entry: DayEntry, date: string, deleting?: Promise<Answer>) => {
    const { id } = entry.log
    show(entry, date)
    const step = begin(id, 'restore', async () => {
      const deleted = await deleting
      if (
        deleted &&
        !deleted.success &&
        !isUnanswered(deleted) &&
        deleted.error !== ActionError.RECORD_NOT_FOUND
      ) {
        return { success: true } // The delete was refused, so it is still there.
      }
      const { kind, log } = withStored(entry, deleted)
      return ask(() => (kind === 'food' ? restoreDietLog(log, date) : restoreWorkoutLog(log, date)))
    })
    const answer = await step.answer
    if (!finish(id, step)) return

    if (answer.success) {
      show(withStored(entry, answer), date)
      settled(entry, date)
      toast({ title: text.restored, description: summary(entry) })
      return
    }
    hide(entry, date)
    readAgain(entry, date)
    let retried = false
    toast({
      variant: 'destructive',
      // Until it is dealt with: this is the last copy of the entry.
      duration: Infinity,
      title: text.undoFailed,
      description: summary(entry, isUnanswered(answer) ? text.undoLost : tError(t, answer.error)),
      action: (
        <ToastAction
          altText={text.undoAlt(nameOf(entry))}
          onClick={() => {
            if (retried) return
            retried = true
            void restore(entry, date)
          }}
        >
          {t.common.tryAgain}
        </ToastAction>
      ),
    })
  }

  const remove = async (entry: DayEntry, date: string, withSets: boolean) => {
    const { id } = entry.log
    // A second tap before the entry is off the screen.
    if (steps.get(id)?.kind === 'delete') return
    hide(entry, date)
    const step = begin(id, 'delete', async () => {
      // A correction still on its way would find the entry gone, or arrive after an Undo.
      await pendingSave(id)
      return ask(() => (entry.kind === 'food' ? deleteDietLog(id) : deleteWorkoutLog(id, withSets)))
    })
    let undone = false
    const message = toast({
      title: text.deleted,
      description: summary(entry),
      duration: UNDO_MS,
      action: withSets ? undefined : (
        <ToastAction
          altText={text.undoAlt(nameOf(entry))}
          onClick={() => {
            if (undone) return
            undone = true
            void restore(entry, date, step.answer)
          }}
        >
          {text.undo}
        </ToastAction>
      ),
    })

    const answer = await step.answer
    if (!finish(id, step)) return // Undo has taken over, and says how that went.

    // Already gone (an earlier try whose answer was lost) is what was asked for.
    if (answer.success || answer.error === ActionError.RECORD_NOT_FOUND) {
      hide(entry, date) // Again: a read that began before may have brought it back.
      settled(entry, date)
      return
    }
    undone = true
    message.dismiss()
    show(entry, date)
    if (answer.error === ActionError.WORKOUT_HAS_SETS) {
      setAsking({ entry, date })
      return
    }
    readAgain(entry, date)
    toast({
      variant: 'destructive',
      title: text.deleteFailed,
      description: summary(entry, isUnanswered(answer) ? text.deleteLost : tError(t, answer.error)),
    })
  }

  /** `onDelete` runs once the entry is really being deleted, to close its editor. */
  const deleteEntry = (entry: DayEntry, date: string, onDelete?: () => void) => {
    if (entry.kind === 'workout' && isTrainingSession(entry.log)) {
      setAsking({ entry, date, onDelete })
      return
    }
    onDelete?.()
    void remove(entry, date, false)
  }

  const confirmDialog = (
    <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {asking && text.confirmTitle(nameOf(asking.entry))}
          </DialogTitle>
          <DialogDescription>{text.confirmDesc}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setAsking(null)}>
            {t.common.cancel}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (!asking) return
              setAsking(null)
              asking.onDelete?.()
              void remove(asking.entry, asking.date, true)
            }}
          >
            {t.common.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { deleteEntry, confirmDialog }
}
