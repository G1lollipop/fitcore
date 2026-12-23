'use server'

import { z } from 'zod'
import { authedUserId } from '@/lib/auth/require-user'
import type { Json } from '@/lib/database.types'
import { ActionError } from '@/lib/errors'
import { estimateSession } from '@/lib/metrics/workout-calories'
import { supabase } from '@/lib/supabaseClient'
import { getTodayDate } from '@/lib/utils/date'

const MAX_EXERCISES = 100
const MAX_SETS_PER_EXERCISE = 200

const finishTrainingSchema = z.object({
  // Generated once per session on the device and reused on every retry; the
  // database uses it as the workout's id, which is what makes retries safe.
  // z.guid() is the 8-4-4-4-12 hex form that zod 3's .uuid() accepted;
  // zod 4's z.uuid() would also require RFC 9562 version/variant digits.
  requestId: z.guid(),
  // The session's edit counter at the moment this snapshot was taken. The
  // database refuses to replace a stored snapshot with an older one.
  revision: z.number().int().min(0).max(2_147_483_647),
  planId: z.guid(),
  workoutName: z.string().trim().min(1).max(200),
  startedAt: z.iso.datetime(),
  exercises: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        completedSets: z
          .array(
            z.object({
              setNumber: z.number().int().min(1).max(1000),
              weightKg: z.number().min(0).max(2000).nullable(),
              reps: z.number().int().min(0).max(10_000).nullable(),
            })
          )
          .max(MAX_SETS_PER_EXERCISE),
      })
    )
    .max(MAX_EXERCISES),
})

export type FinishTrainingInput = z.infer<typeof finishTrainingSchema>

/**
 * zod 3 checks every entry of an array before it applies `.max()`, so an
 * oversized list costs time and memory in proportion to its length
 * (GHSA-mrhx-c7xc-m3w5). The list limits are therefore checked by length
 * first; anything that is not a list is left for the schema to reject.
 */
function listsWithinLimits(input: unknown): boolean {
  const exercises = (input as { exercises?: unknown } | null)?.exercises
  if (!Array.isArray(exercises)) return true
  if (exercises.length > MAX_EXERCISES) return false
  return exercises.every((exercise) => {
    const sets = (exercise as { completedSets?: unknown } | null)?.completedSets
    return !Array.isArray(sets) || sets.length <= MAX_SETS_PER_EXERCISE
  })
}

/** The user's weight, or `null` when it is not set or cannot be read: a workout is saved either way. */
async function readWeightKg(userId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('user_settings')
      .select('weight')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) console.warn('[finishTrainingSession] could not read the weight:', error.message)
    return data?.weight ?? null
  } catch (error) {
    console.warn('[finishTrainingSession] could not read the weight:', String(error))
    return null
  }
}

/**
 * Persist a finished in-app training session: one summary `workout_logs` row
 * plus one `workout_set_logs` row per completed set.
 *
 * Everything — both tables and the daily aggregate refresh — is written by the
 * `finish_training_session` database function in a single transaction, so
 * `success: true` means exactly the snapshot passed to this call is what the
 * server stores — written now, or already stored by an earlier identical call
 * (a retry after a failure or a lost response never adds a second workout).
 * `revision` echoes the revision that was confirmed. `durationMinutes` is left
 * out when an earlier call stored the workout, because its duration was kept.
 * `success: false` means this call stored nothing.
 *
 * `SAVE_CONFLICT` means the server holds a different save of this session and
 * left it untouched: either a newer revision, or the same revision with
 * different sets (the session was edited in two places). The caller must keep
 * its local copy.
 */
export async function finishTrainingSession(
  input: FinishTrainingInput
): Promise<
  | { success: true; workoutLogId: string; revision: number; durationMinutes?: number }
  | { success: false; error: string }
> {
  const a = await authedUserId()
  if (!a.ok) return a.result
  const userId = a.userId

  if (!listsWithinLimits(input)) {
    return { success: false, error: ActionError.VALIDATION_FAILED }
  }
  const parsed = finishTrainingSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: ActionError.VALIDATION_FAILED }
  }
  const { requestId, revision, planId, workoutName, startedAt, exercises } = parsed.data

  const sets = exercises.flatMap((ex) =>
    ex.completedSets.map((set) => ({
      exercise_name: ex.name,
      set_number: set.setNumber,
      weight_kg: set.weightKg,
      reps: set.reps,
    }))
  )
  const { durationMinutes, caloriesBurned } = estimateSession({
    elapsedMinutes: (Date.now() - new Date(startedAt).getTime()) / 60000,
    setCount: sets.length,
    weightKg: await readWeightKg(userId),
  })

  const { data, error } = await supabase.rpc('finish_training_session', {
    p_user_id: userId,
    p_request_id: requestId,
    p_revision: revision,
    // Same calendar day the dashboard reads (`getTodayDate`), not the UTC date
    // — otherwise a session finished after local midnight lands on yesterday.
    p_date: getTodayDate(),
    p_plan_id: planId,
    p_workout_name: workoutName,
    p_duration_minutes: durationMinutes,
    p_calories_burned: caloriesBurned,
    p_sets: sets as unknown as Json,
  })

  if (error) {
    console.error('[finishTrainingSession] atomic save error:', error.message)
    return { success: false, error: ActionError.DB_INSERT_FAILED }
  }

  const reply = data && typeof data === 'object' && !Array.isArray(data) ? data : null
  if (!reply || reply.workout_log_id !== requestId) {
    console.error('[finishTrainingSession] atomic save returned an invalid result')
    return { success: false, error: ActionError.DB_INSERT_FAILED }
  }

  // The server holds a different save of this session (a newer revision, or
  // other sets at this revision) and did not touch it.
  if (reply.status === 'stale' || reply.status === 'conflict') {
    return { success: false, error: ActionError.SAVE_CONFLICT }
  }

  // Success is reported only for the snapshot sent in this call: written now
  // ('saved') or already stored identically ('unchanged'), at this revision.
  // Anything else must leave the client holding its local copy.
  if (
    (reply.status !== 'saved' && reply.status !== 'unchanged') ||
    reply.revision !== revision
  ) {
    console.error('[finishTrainingSession] atomic save returned an invalid result')
    return { success: false, error: ActionError.DB_INSERT_FAILED }
  }

  return {
    success: true,
    workoutLogId: requestId,
    revision,
    ...(reply.status === 'saved' && { durationMinutes }),
  }
}
