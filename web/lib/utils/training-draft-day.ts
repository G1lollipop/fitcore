import {
  clearTrainingSession,
  loadTrainingSession,
  saveTrainingSession,
} from '@/lib/training/session-state'

/**
 * An unfinished workout is kept in the browser under the day it was started on,
 * and only looked for under today. These carry it over when the day turns.
 */
interface Draft {
  userId: string
  planId: string
}

// Plan days have no id of their own; the training screen stores '' too.
const at = ({ userId, planId }: Draft, date: string) => ({ userId, planId, dayId: '', date })

export function hasTrainingDraft({ date, ...draft }: Draft & { date: string }): boolean {
  try {
    return loadTrainingSession(at(draft, date)) !== null
  } catch {
    return false // The browser's storage is blocked: there is nothing in it.
  }
}

/** Move a workout with logged sets to another day, unless that day already has one. */
export function moveTrainingDraft({
  from,
  to,
  ...draft
}: Draft & { from: string; to: string }): void {
  try {
    if (hasTrainingDraft({ ...draft, date: to })) return
    const session = loadTrainingSession(at(draft, from))
    if (!session?.exercises.some((ex) => ex.completedSets.length > 0)) return
    saveTrainingSession(session, at(draft, to))
    if (hasTrainingDraft({ ...draft, date: to })) clearTrainingSession(at(draft, from))
  } catch (error) {
    console.error('[new day] could not carry the workout over:', error)
  }
}
