'use server'

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { authedUserId, getUserIdOrNull } from '@/lib/auth/require-user'
import type { Json } from '@/lib/database.types'
import { ActionError } from '@/lib/errors'
import { inSavedOrder } from '@/lib/metrics/training-history'
import { estimateSession } from '@/lib/metrics/workout-calories'
import { TRAINING_LIMITS } from '@/lib/training/limits'
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats'
import { readWeightKg } from '@/lib/stats/read-weight'
import { supabase } from '@/lib/supabaseClient'
import type { WorkoutLogItem } from './types'

// `workout_set_logs` has no `user_id`, and this client is not held back by row level
// security: both actions start from the user's own `workout_logs` row.

export interface StoredSet {
  exercise_name: string
  weight_kg: number | null
  reps: number | null
}

/** A workout's sets as stored now, in order, and the revision an edit of them builds on. */
export interface WorkoutToEdit {
  revision: number | null
  sets: StoredSet[]
}

/** Read each time the editor opens, so that no old copy is edited. `null`: could not be read. */
export async function getWorkoutToEdit(workoutLogId: string): Promise<WorkoutToEdit | null> {
  const userId = await getUserIdOrNull()
  if (!userId || !z.guid().safeParse(workoutLogId).success) return null
  const { data, error } = await supabase
    .from('workout_logs')
    .select('session_revision, workout_set_logs(exercise_name, set_number, weight_kg, reps, logged_at)')
    .eq('id', workoutLogId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) console.error('[getWorkoutToEdit] Query failed:', error.message)
  if (!data) return null
  const sets = inSavedOrder(data.workout_set_logs)
  // The exercises as they come, and the sets of each by their number.
  const names = [...new Set(sets.map((row) => row.exercise_name))]
  const rows = names.flatMap((name) =>
    sets.filter((row) => row.exercise_name === name).sort((x, y) => x.set_number - y.set_number)
  )
  return {
    revision: data.session_revision,
    sets: rows.map(({ exercise_name, weight_kg, reps }) => ({ exercise_name, weight_kg, reps })),
  }
}

const editSchema = z.object({
  workoutLogId: z.guid(),
  /** Higher than the one read, and again for every change sent after a lost answer. */
  revision: z.number().int().min(1).max(2_147_483_647),
  exercises: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(TRAINING_LIMITS.nameLength),
        sets: z
          .array(
            z
              .object({
                weightKg: z.number().min(0).max(TRAINING_LIMITS.weightKg).nullable(),
                reps: z.number().int().min(0).max(TRAINING_LIMITS.reps).nullable(),
              })
              .refine((set) => set.weightKg !== null || set.reps !== null)
          )
          .min(1)
          .max(TRAINING_LIMITS.sets),
      })
    )
    .min(1)
    .max(TRAINING_LIMITS.exercises),
})

export type EditWorkoutSetsInput = z.infer<typeof editSchema>

/**
 * Replace the sets of a finished workout. It stays the same workout: its id, day, time,
 * name and duration are kept, and the number of sets follows.
 *
 * It goes through `finish_training_session` once more, in one transaction. The database
 * refuses a revision that is not newer, so of two edits made at once one gets
 * `SAVE_CONFLICT`, and a late save from Training cannot undo an edit. A workout that was
 * saved before sessions had a revision gets one first.
 *
 * That function never touches a workout that was edited in Record. Those rows are written
 * here. First the edit takes its revision by the same rule, so another one gets the same
 * `SAVE_CONFLICT`. Then all sets are written in one statement, over the rows that are there,
 * the workout gets their number, and what is left over is removed. Stopped anywhere, it reports
 * a failure, and the same call again, also while the first still runs, ends with the same rows.
 * When a newer edit takes the revision while the sets are written, this one stops there: the
 * number stays that of the newer edit, none of its sets are removed, and the user is told.
 */
export async function editWorkoutSets(
  input: EditWorkoutSetsInput
): Promise<
  | {
      success: true
      data: Pick<WorkoutLogItem, 'id' | 'sets' | 'calories_burned' | 'session_revision'>
    }
  | { success: false; error: string }
> {
  const a = await authedUserId()
  if (!a.ok) return a.result
  const userId = a.userId

  const parsed = editSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED }
  const { workoutLogId: id, revision, exercises } = parsed.data

  const { data: log, error: readError } = await supabase
    .from('workout_logs')
    .select(
      'date, logged_at, workout_name, sets, duration_minutes, calories_burned, plan_id, session_revision, workout_set_logs(id)'
    )
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (readError) {
    console.error('[editWorkoutSets] Read error:', readError.message)
    return { success: false, error: ActionError.DB_UPDATE_FAILED }
  }
  if (!log) return { success: false, error: ActionError.ORIGINAL_RECORD_GONE }

  const sets = exercises.flatMap((exercise) =>
    exercise.sets.map((set, i) => ({
      exercise_name: exercise.name,
      set_number: i + 1,
      weight_kg: set.weightKg,
      reps: set.reps,
    }))
  )
  const calories = await caloriesFor(userId, log, sets.length)

  const saved = {
    success: true as const,
    data: { id, sets: sets.length, calories_burned: calories, session_revision: revision },
  }

  const { data: closed, error: closedError } = await supabase
    .from('training_session_closures')
    .select('request_id')
    .eq('request_id', id)
    .maybeSingle()
  if (closedError) {
    console.error('[editWorkoutSets] Read error:', closedError.message)
    return { success: false, error: ActionError.DB_UPDATE_FAILED }
  }
  if (!closed) {
    if (log.session_revision === null) {
      const { error } = await supabase
        .from('workout_logs')
        .update({ session_revision: 0 })
        .eq('id', id)
        .eq('user_id', userId)
        .is('session_revision', null)
      if (error) {
        console.error('[editWorkoutSets] Write error:', error.message)
        return { success: false, error: ActionError.DB_UPDATE_FAILED }
      }
    }
    const { data, error } = await supabase.rpc('finish_training_session', {
      p_user_id: userId,
      p_request_id: id,
      p_revision: revision,
      p_date: log.date,
      // Not changed by a later save, so it only has to be a valid value.
      p_plan_id: log.plan_id ?? id,
      p_workout_name: log.workout_name,
      p_duration_minutes: log.duration_minutes,
      p_calories_burned: calories,
      p_sets: sets as unknown as Json,
    })
    if (error) {
      console.error('[editWorkoutSets] atomic save error:', error.message)
      return { success: false, error: ActionError.DB_UPDATE_FAILED }
    }
    const status = (data as { status?: string } | null)?.status
    if (status !== 'saved' && status !== 'unchanged') {
      return { success: false, error: ActionError.SAVE_CONFLICT }
    }
    return saved
  }

  // Take the revision, in one statement: from an older one, or again for the same sets.
  const hash = sha256(JSON.stringify(sets))
  const { data: taken, error: takeError } = await supabase
    .from('workout_logs')
    .update({ session_revision: revision, session_snapshot_hash: hash })
    .eq('id', id)
    .eq('user_id', userId)
    .or(
      `session_revision.is.null,session_revision.lt.${revision},and(session_revision.eq.${revision},session_snapshot_hash.eq.${hash})`
    )
    .select('id')
  if (takeError) {
    console.error('[editWorkoutSets] Write error:', takeError.message)
    return { success: false, error: ActionError.DB_UPDATE_FAILED }
  }
  if (taken.length === 0) return { success: false, error: ActionError.SAVE_CONFLICT }

  // In a fixed order, and with the same ids for new rows, so that a repeat writes the same.
  const stored = log.workout_set_logs.map((row) => row.id).sort()
  const ids = [...stored, ...newRowIds(id, stored, sets.length - stored.length)]
  const start = Date.parse(log.logged_at)
  const { error: setsError } = await supabase.from('workout_set_logs').upsert(
    sets.map((set, i) => ({
      ...set,
      id: ids[i]!,
      workout_log_id: id,
      // Keeps the order of the exercises, which the table has no column for.
      logged_at: new Date(start + i).toISOString(),
    }))
  )
  const { data: kept, error: logError } = setsError
    ? { data: null, error: setsError }
    : await supabase
        .from('workout_logs')
        .update({ sets: sets.length, calories_burned: calories })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('session_revision', revision)
        .select('id')
  if (kept?.length === 0) return { success: false, error: ActionError.SAVE_CONFLICT }
  const extra = stored.slice(sets.length)
  const { error: extraError } =
    logError || extra.length === 0
      ? { error: logError }
      : await supabase.from('workout_set_logs').delete().eq('workout_log_id', id).in('id', extra)
  if (extraError) {
    console.error('[editWorkoutSets] Write error:', extraError.message)
    return { success: false, error: ActionError.DB_UPDATE_FAILED }
  }
  await recomputeDailyStats(userId, log.date)
  return saved
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Ids that depend only on the workout and the rows it has. */
function newRowIds(workoutId: string, taken: string[], count: number): string[] {
  const ids: string[] = []
  for (let n = 0; ids.length < count; n++) {
    const id = sha256(`${workoutId}/${n}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
    if (!taken.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * The sets limit how much of the time counts as training, so another number of sets can
 * mean other calories. Calories that are not the app's own estimate were typed: they stay.
 */
async function caloriesFor(
  userId: string,
  log: { sets: number | null; duration_minutes: number; calories_burned: number },
  setCount: number
): Promise<number> {
  if (log.sets === null || log.sets === setCount) return log.calories_burned
  const weightKg = await readWeightKg(userId)
  const estimate = (count: number) =>
    estimateSession({ elapsedMinutes: log.duration_minutes, setCount: count, weightKg })
      .caloriesBurned
  return estimate(log.sets) === log.calories_burned ? estimate(setCount) : log.calories_burned
}
