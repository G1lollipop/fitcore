import {
  buildTrainingSessionKey,
  clearTrainingSession,
  loadTrainingSession,
  saveTrainingSession,
  withStorage,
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
 * An unfinished workout, and the plan it is kept under. That plan may be gone; one
 * set aside for another workout of its plan is kept under its own id instead.
 */
export interface TrainingDraft {
  planId: string
  session: TrainingSession
}

/** Every unfinished workout of a day: those with logged sets first, then the latest. */
function draftsOn(userId: string, date: string): TrainingDraft[] {
  const [start, end] = buildTrainingSessionKey({ userId, planId: '*', dayId: '', date }).split('*')
  const keys = withStorage<string[]>([], (storage) =>
    Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '')
  )
  return keys
    .filter((key) => key.startsWith(start!) && key.endsWith(end!))
    .flatMap((key) => {
      const planId = key.slice(start!.length, -end!.length)
      const session = loadTrainingSession(at({ userId, planId }, date))
      return session ? { planId, session } : []
    })
    .sort(
      (a, b) =>
        Number(hasSets(b.session)) - Number(hasSets(a.session)) ||
        b.session.startedAt.getTime() - a.session.startedAt.getTime()
    )
}

/**
 * Move every unfinished workout to another day, also those of a plan that is gone.
 * Where that day has another workout of the same plan, the moved one is set aside
 * beside it, so neither replaces the other.
 */
export function moveTrainingDrafts(params: { userId: string; from: string; to: string }): void {
  const { userId, from, to } = params
  if (from === to) return
  for (const { planId, session } of draftsOn(userId, from)) {
    const there = loadTrainingSession(at({ userId, planId }, to))
    const taken = there !== null && there.requestId !== session.requestId
    moveDraft(
      at({ userId, planId }, from),
      at({ userId, planId: taken ? session.requestId : planId }, to)
    )
  }
}

/**
 * The unfinished workout to offer on a day, whatever became of its plan: a plan
 * can be deleted, and an adjusted one has a new id. One with logged sets moves
 * along to the active plan, if there is one without a workout of its own; a workout
 * that was only opened never hides it. The session itself still names the
 * plan it was trained on, which is what it is saved under.
 */
export function findTrainingDraft({
  userId,
  date,
  planId,
}: {
  userId: string
  date: string
  planId?: string
}): TrainingDraft | null {
  const drafts = draftsOn(userId, date)
  if (!planId) return drafts[0] ?? null
  const other = drafts.find((draft) => draft.planId !== planId && hasSets(draft.session))
  if (other) moveDraft(at({ userId, planId: other.planId }, date), at({ userId, planId }, date))
  const own = loadTrainingSession(at({ userId, planId }, date))
  return own && (hasSets(own) || !other) ? { planId, session: own } : (other ?? null)
}
