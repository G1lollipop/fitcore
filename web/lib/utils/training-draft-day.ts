import {
  clearTrainingSession,
  loadTrainingSession,
  saveTrainingSession,
  type TrainingSession,
} from '@/lib/training/session-state'

/**
 * An unfinished workout is kept in the browser under the day it was started on,
 * and only looked for under today. These carry it over when the day turns.
 */
interface Draft {
  userId: string
  planId: string
}

const hasSets = (session: TrainingSession | null) =>
  !!session?.exercises.some((ex) => ex.completedSets.length > 0)

// Plan days have no id of their own; the training screen stores '' too.
const at = ({ userId, planId }: Draft, date: string) => ({ userId, planId, dayId: '', date })

/** Whether an unfinished workout with logged sets is kept under this day. */
export function hasLoggedDraft({ date, ...draft }: Draft & { date: string }): boolean {
  try {
    return hasSets(loadTrainingSession(at(draft, date)))
  } catch {
    return false // The browser's storage is blocked: there is nothing in it.
  }
}

/** Whether `copy` is the same workout and holds every set that is logged in `session`. */
const holdsAllSets = (copy: TrainingSession | null, session: TrainingSession) =>
  copy?.requestId === session.requestId &&
  session.exercises.every((ex, i) =>
    ex.completedSets.every((set) =>
      copy.exercises[i]?.completedSets.some(
        (kept) =>
          kept.loggedAt.getTime() === set.loggedAt.getTime() &&
          kept.weightKg === set.weightKg &&
          kept.reps === set.reps
      )
    )
  )

/**
 * Move a workout with logged sets to another day, unless that day already has
 * one. The old copy goes only when the new day's holds all of its sets.
 */
export function moveTrainingDraft({
  from,
  to,
  ...draft
}: Draft & { from: string; to: string }): void {
  try {
    const session = loadTrainingSession(at(draft, from))
    if (from === to || !session) return
    if (hasSets(session) && !loadTrainingSession(at(draft, to))) {
      saveTrainingSession(session, at(draft, to))
    }
    if (holdsAllSets(loadTrainingSession(at(draft, to)), session)) {
      clearTrainingSession(at(draft, from))
    }
  } catch (error) {
    console.error('[new day] could not carry the workout over:', error)
  }
}
