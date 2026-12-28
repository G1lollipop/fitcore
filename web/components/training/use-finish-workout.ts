'use client'

import { useEffect, useRef, useState } from 'react'
import { finishTrainingSession } from '@/app/actions/training'
import { ActionError } from '@/lib/errors'
import type { ExerciseHistory } from '@/lib/metrics/training-history'
import { useForgetWorkoutSets } from '@/lib/queries/training-history'
import {
  clearTrainingSessionIfSaved,
  countDone,
  type TrainingSession,
} from '@/lib/training/session-state'
import { bestExercises, countLeft } from '@/lib/training/workout-progress'
import type { WorkoutSummary } from '@/lib/training/workout-summary'
import { settle } from '@/lib/utils/settle'

/** `unexpected`: signing in again may be what it takes. */
type SaveProblem = 'failed' | 'conflict' | 'unexpected'

interface FinishWorkoutOptions {
  session: TrainingSession
  /** What the browser keeps its copy of the session under. */
  keptUnder: Parameters<typeof clearTrainingSessionIfSaved>[0]
  /** Whether it keeps one. */
  kept: boolean
  histories?: ExerciseHistory[]
  /** Everything on the screen is stored. */
  onSaved: (summary: WorkoutSummary) => void
}

/** Saves a workout as finished: its summary and every set, in one transaction. */
export function useFinishWorkout({
  session,
  keptUnder,
  kept,
  histories,
  onSaved,
}: FinishWorkoutOptions) {
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<SaveProblem | null>(null)
  const forgetWorkoutSets = useForgetWorkoutSets()

  // The session as it is while a save is on its way.
  const latest = useRef(session)
  useEffect(() => {
    latest.current = session
  }, [session])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const finish = async () => {
    setSaving(true)
    setProblem(null)

    // The snapshot the server has confirmed it stores, once that is also
    // everything logged on this screen.
    let confirmed: TrainingSession | null = null
    let minutes: number | null = null
    let why: SaveProblem = 'failed'
    try {
      // Sets can still be logged or removed while a save is in flight, so a
      // confirmed save is only the end if nothing changed since it was sent.
      // Otherwise save again with the newer snapshot.
      for (;;) {
        const snapshot = latest.current
        const res = await settle(
          finishTrainingSession({
            // The session's own id: a retry resends it, so the server rewrites the
            // same workout instead of adding a duplicate.
            requestId: snapshot.requestId,
            // Orders this snapshot against any other save of the session.
            revision: snapshot.revision,
            planId: snapshot.planId,
            workoutName: snapshot.dayName,
            startedAt: snapshot.startedAt.toISOString(),
            exercises: snapshot.exercises.map((ex) => ({
              name: ex.exercise.name,
              completedSets: ex.completedSets.map((s) => ({
                setNumber: s.setNumber,
                weightKg: s.weightKg,
                reps: s.reps,
              })),
            })),
          })
        )
        // Whatever the answer, the sets may have been stored. They are saved under
        // the session's id, and Record may have read an earlier save of them.
        forgetWorkoutSets(snapshot.requestId)
        if (!res.success) {
          // The server holds a different save of this session and kept it.
          if (res.error === ActionError.SAVE_CONFLICT) why = 'conflict'
          else if (res.error === 'UNEXPECTED_ANSWER' || res.error === ActionError.UNAUTHORIZED)
            why = 'unexpected'
          break
        }
        // Only a confirmation of the snapshot that was sent counts. A reply
        // about any other revision — even the one now on screen — says
        // nothing about what was submitted here.
        if (res.revision !== snapshot.revision) break
        // Saved, and nothing has changed since it was sent: done.
        if (latest.current.revision === snapshot.revision) {
          confirmed = snapshot
          minutes = res.durationMinutes ?? null
          break
        }
      }
    } catch (err) {
      console.error('[TrainingMode] finishTrainingSession threw:', err)
    }
    setSaving(false)

    if (!confirmed) {
      // Keep the locally persisted session until the server confirms the whole
      // save (summary + every set, one transaction). The logged sets are the
      // user's work, so anything short of that leaves them in place to retry.
      setProblem(why)
      return
    }

    // Clears only the exact snapshot that was confirmed. If the stored session
    // is anything else (this screen was closed and the session resumed while
    // the save was in flight, or another tab holds its own copy), it stays.
    const cleared = clearTrainingSessionIfSaved(keptUnder, confirmed, !kept)
    // A screen that was closed mid-save must not close the one that resumed
    // the session and is still showing sets this save did not cover.
    if (!cleared && !mounted.current) return
    onSaved({
      done: countDone(confirmed.exercises),
      left: countLeft(confirmed.exercises),
      minutes,
      best: bestExercises(confirmed.exercises, histories),
    })
  }

  return { finish, saving, problem }
}
