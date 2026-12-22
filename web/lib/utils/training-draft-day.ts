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

type Place = ReturnType<typeof at>

/**
 * Move a workout with logged sets, unless there already is one at the new place.
 * The old copy goes only when the new one holds all of its sets.
 */
function moveDraft(from: Place, to: Place): void {
  try {
    const session = loadTrainingSession(from)
    if (!session) return
    if (hasSets(session) && !loadTrainingSession(to)) saveTrainingSession(session, to)
    if (holdsAllSets(loadTrainingSession(to), session)) clearTrainingSession(from)
  } catch (error) {
    console.error('[training] could not carry the workout over:', error)
  }
}

/** Move an unfinished workout to another day. */
export function moveTrainingDraft({
  from,
  to,
  ...draft
}: Draft & { from: string; to: string }): void {
  if (from !== to) moveDraft(at(draft, from), at(draft, to))
}

/**
 * Keep an unfinished workout within reach when another plan becomes the active
 * one: an adjusted plan has a new id, and drafts are looked up under the active
 * plan's. The session itself still names the plan it was trained on, which is
 * what it is saved under.
 */
export function moveTrainingDraftToPlan(params: {
  userId: string
  date: string
  fromPlan: string
  toPlan: string
}): void {
  const { userId, date, fromPlan, toPlan } = params
  if (fromPlan === toPlan) return
  moveDraft(at({ userId, planId: fromPlan }, date), at({ userId, planId: toPlan }, date))
}
