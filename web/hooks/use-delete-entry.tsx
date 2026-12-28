'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { deleteDietLog, restoreDietLog } from '@/app/actions/food-log'
import { deleteWorkoutLog, restoreWorkoutLog } from '@/app/actions/workout-log'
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

/**
 * After a delete the next row moves under the finger, so the second tap of a
 * double tap would delete that one too.
 */
const DOUBLE_TAP_MS = 500

type Stored = {
  success: boolean
  data?: DietLogItem | WorkoutLogItem
  /** The day a deleted entry was on. */
  date?: string
  error?: string
}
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

/**
 * The user whose page is up, once per component using the hook, and the messages
 * shown so far. A message, or a request still on its way, outlives the page, and
 * someone else may sign in meanwhile: they must not see the entry or get it.
 */
const pageUsers: string[] = []
let messages: { userId: string; dismiss: () => void }[] = []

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
 * `userId` is whose entries these are. An Undo is only for that user: it goes away
 * when someone else's page opens, and the server refuses it for anyone else.
 *
 * Render `confirmDialog` next to whatever calls `deleteEntry`.
 */
export function useDeleteEntry(userId: string | undefined) {
  const t = useT()
  const text = t.deleteEntry
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog, applyWorkoutLog, removeLogs } = useDashboardActions()
  const history = useHistoryActions()
  const { handleDayChanged, readTrainingAgain } = useLogChanges()
  const [asking, setAsking] = useState<{
    entry: DayEntry
    date: string
    onDelete?: () => void
  } | null>(null)
  const lastDelete = useRef({ id: '', at: 0 })

  useEffect(() => {
    if (!userId) return
    pageUsers.push(userId)
    for (const message of messages) if (message.userId !== userId) message.dismiss()
    messages = messages.filter((message) => message.userId === userId)
    return () => void pageUsers.splice(pageUsers.indexOf(userId), 1)
  }, [userId])

  /** False once the page is gone: the caches may be someone else's by now. */
  const onPage = () => !!userId && pageUsers.includes(userId)
  /** Nothing about these entries may be shown or read there. */
  const onOthersPage = () => pageUsers.length > 0 && !onPage()

  const say = (message: Parameters<typeof toast>[0]) => {
    if (!userId || onOthersPage()) return
    const { dismiss } = toast(message)
    messages.push({ userId, dismiss })
    return dismiss
  }

  const todayShows = (date: string) => {
    const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
    return !!shown?.today && shown.date === date
  }

  const hide = ({ kind, log }: DayEntry, date: string) => {
    if (!onPage()) return
    removeLogs(new Set([log.id]))
    if (kind === 'food') history.removeFood(date, log.id)
    else history.removeWorkout(date, log.id)
  }
  const show = (entry: DayEntry, date: string) => {
    if (!onPage()) return
    if (entry.kind === 'food') {
      if (todayShows(date)) applyDietLog(entry.log)
      history.addPendingFood(date, entry.log)
    } else {
      if (todayShows(date)) applyWorkoutLog(entry.log)
      history.addPendingWorkout(date, entry.log)
    }
  }
  /** The caches do not hold the result, or nobody knows it: read the day. */
  const readAgain = (entry: DayEntry, date: string) => {
    if (!onOthersPage()) handleDayChanged({ date, kind: entry.kind, patched: false })
  }
  /** The caches of the day hold the result. The week's chart and a workout's history may still need a read. */
  const settled = (entry: DayEntry, date: string) => {
    // Without the page nothing was patched, so it reads when it opens again.
    if (!onPage()) return readAgain(entry, date)
    if (entry.kind === 'workout') readTrainingAgain()
    if (!todayShows(date)) handleDayChanged({ date, kind: entry.kind, patched: true })
  }

  const summary = (entry: DayEntry, reason?: string) => (
    <>
      <bdi className="line-clamp-2 wrap-anywhere">{nameOf(entry)}</bdi>
      {reason && <span className="block">{reason}</span>}
    </>
  )

  const restore = async (
    entry: DayEntry,
    date: string,
    owner: string,
    deleting?: Promise<Answer>,
    quiet = false
  ) => {
    const { id } = entry.log
    show(entry, date)
    // The entry may have been moved elsewhere since this list was read.
    let storedDate = date
    const step = begin(id, 'restore', async () => {
      const deleted = await deleting
      if (deleted && 'date' in deleted && deleted.date) storedDate = deleted.date
      if (
        deleted &&
        !deleted.success &&
        !isUnanswered(deleted) &&
        deleted.error !== ActionError.RECORD_NOT_FOUND
      ) {
        return { success: true } // The delete was refused, so it is still there.
      }
      const { kind, log } = withStored(entry, deleted)
      return ask(() =>
        kind === 'food'
          ? restoreDietLog(log, storedDate, owner)
          : restoreWorkoutLog(log, storedDate, owner)
      )
    })
    const answer = await step.answer
    if (!finish(id, step)) return

    if (answer.success) {
      if (storedDate !== date) hide(entry, date)
      show(withStored(entry, answer), storedDate)
      settled(entry, storedDate)
      if (!quiet) say({ title: text.restored, description: summary(entry) })
      return
    }
    hide(entry, date)
    readAgain(entry, date)
    let retried = false
    say({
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
            void restore(entry, storedDate, owner, undefined, quiet)
          }}
        >
          {t.common.tryAgain}
        </ToastAction>
      ),
    })
  }

  const remove = async (entry: DayEntry, date: string, withSets: boolean, quiet = false) => {
    const { id } = entry.log
    // A second tap before the entry is off the screen.
    if (!userId || steps.get(id)?.kind === 'delete') return
    lastDelete.current = { id, at: Date.now() }
    hide(entry, date)
    const step = begin(id, 'delete', async () => {
      // A correction still on its way would find the entry gone, or arrive after an Undo.
      await pendingSave(id)
      return ask(() => (entry.kind === 'food' ? deleteDietLog(id) : deleteWorkoutLog(id, withSets)))
    })
    let undone = false
    const dismiss = quiet
      ? undefined
      : say({
          title: text.deleted,
          description: summary(entry),
          duration: UNDO_MS,
          action: withSets ? undefined : (
            <ToastAction
              altText={text.undoAlt(nameOf(entry))}
              onClick={() => {
                if (undone) return
                undone = true
                void restore(entry, date, userId, step.answer)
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
    dismiss?.()
    show(entry, date)
    if (answer.error === ActionError.WORKOUT_HAS_SETS) {
      if (onPage()) setAsking({ entry, date })
      else readAgain(entry, date)
      return
    }
    readAgain(entry, date)
    say({
      variant: 'destructive',
      title: text.deleteFailed,
      description: summary(entry, isUnanswered(answer) ? text.deleteLost : tError(t, answer.error)),
    })
  }

  /** `onDelete` runs once the entry is really being deleted, to close its editor. */
  const deleteEntry = (entry: DayEntry, date: string, onDelete?: () => void) => {
    const { id, at } = lastDelete.current
    if (entry.log.id !== id && Date.now() - at < DOUBLE_TAP_MS) return
    if (entry.kind === 'workout' && isTrainingSession(entry.log)) {
      setAsking({ entry, date, onDelete })
      return
    }
    onDelete?.()
    void remove(entry, date, false)
  }

  /**
   * The same for a page that keeps the row and offers `putBack` in it, so there is no
   * message. Not for a workout with sets.
   */
  const leaveOut = (entry: DayEntry, date: string) => void remove(entry, date, false, true)
  const putBack = (entry: DayEntry, date: string) => {
    const step = steps.get(entry.log.id)
    if (!userId || step?.kind === 'restore') return
    void restore(entry, date, userId, step?.answer, true)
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
          <Button variant="outline" autoFocus onClick={() => setAsking(null)}>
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

  return { deleteEntry, leaveOut, putBack, confirmDialog }
}
