'use server'

import { z } from 'zod'
import { getUserIdOrNull } from '@/lib/auth/require-user'
import {
  buildExerciseHistory,
  exerciseKey,
  inSavedOrder,
  type ExerciseHistory,
  type StoredWorkout,
} from '@/lib/metrics/training-history'
import { buildStrength, STRENGTH_DAYS, type StrengthLine } from '@/lib/metrics/strength'
import { buildRecap, lastWeekOf, type WeeklyRecap } from '@/lib/metrics/weekly-recap'
import { supabase } from '@/lib/supabaseClient'
import { addDays, isDateStr } from '@/lib/utils/date'

// `workout_set_logs` has no `user_id`, and this client is not held back by row
// level security. Every read here therefore starts from the user's own
// `workout_logs` rows and takes the sets that hang off them, never the reverse.

/** The most workouts one read brings back (the API's own limit per request). */
const MAX_WORKOUTS = 1000

const historyInput = z.object({
  names: z.array(z.string().max(200)).min(1).max(100),
  sessionId: z.guid(),
})

/**
 * A pattern that finds at least every stored spelling of an exercise, and holds
 * nothing but letters, digits and wildcards, so a name can never change the
 * query. Which rows really match is decided by `exerciseKey`.
 */
const namePattern = (key: string) => `${key.slice(0, 40).replace(/[^a-z0-9]+/g, '%')}%`

/**
 * What the signed-in user did in earlier workouts, for each named exercise that
 * was done before. `sessionId` is the workout in progress: a copy of it that is
 * already saved is not an earlier one.
 *
 * `null` when it could not be read; `[]` when none of them was done before.
 */
export async function getExerciseHistory(
  names: string[],
  sessionId: string
): Promise<ExerciseHistory[] | null> {
  const userId = await getUserIdOrNull()
  const input = historyInput.safeParse({ names, sessionId })
  if (!userId || !input.success) return null

  const patterns = [...new Set(input.data.names.map((name) => namePattern(exerciseKey(name))))]
  const { data, error } = await supabase
    .from('workout_logs')
    .select('date, logged_at, workout_set_logs!inner(exercise_name, set_number, weight_kg, reps)')
    .eq('user_id', userId)
    .neq('id', input.data.sessionId)
    .or(patterns.map((pattern) => `exercise_name.ilike.${pattern}`).join(','), {
      referencedTable: 'workout_set_logs',
    })
    .order('date', { ascending: false })
    .order('logged_at', { ascending: false })
    .limit(MAX_WORKOUTS)

  if (error) {
    console.error('[getExerciseHistory] Query failed:', error.message)
    return null
  }
  const workouts = data as StoredWorkout[]
  return buildExerciseHistory(input.data.names, workouts, workouts.length < MAX_WORKOUTS)
}

export interface WorkoutSet {
  exercise_name: string
  set_number: number
  weight_kg: number | null
  reps: number | null
}

/**
 * The sets of one of the signed-in user's workouts. `[]`: it has none (it was
 * typed in, not trained in the app). `null`: could not be read, or not theirs.
 */
export async function getWorkoutSets(workoutLogId: string): Promise<WorkoutSet[] | null> {
  const userId = await getUserIdOrNull()
  if (!userId || !z.guid().safeParse(workoutLogId).success) return null

  const { data, error } = await supabase
    .from('workout_logs')
    .select('id, workout_set_logs(exercise_name, set_number, weight_kg, reps, logged_at)')
    .eq('id', workoutLogId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) {
    console.error('[getWorkoutSets] Query failed:', error.message)
    return null
  }
  if (!data) return null
  return inSavedOrder(data.workout_set_logs).map(
    ({ exercise_name, set_number, weight_kg, reps }) => ({ exercise_name, set_number, weight_kg, reps })
  )
}

export interface Progress {
  recap: WeeklyRecap
  /** Exercises trained on two days or more, the most recently trained first. */
  strength: StrengthLine[]
}

/**
 * What Trends says beside its charts: last week in numbers, and how the heaviest
 * set of each exercise moved over the last {@link STRENGTH_DAYS} days. Only the
 * results are sent, not the sets. `null` when any of it could not be read.
 */
export async function getProgress(today: string): Promise<Progress | null> {
  const userId = await getUserIdOrNull()
  if (!userId || !isDateStr(today)) return null

  const week = lastWeekOf(today)
  const [workoutsRes, foodRes] = await Promise.all([
    supabase
      .from('workout_logs')
      .select('date, logged_at, workout_set_logs(exercise_name, set_number, weight_kg, reps)')
      .eq('user_id', userId)
      .gte('date', addDays(today, 1 - STRENGTH_DAYS))
      .lte('date', today)
      .order('date', { ascending: false })
      .order('logged_at', { ascending: false })
      .limit(MAX_WORKOUTS),
    supabase
      .from('food_logs')
      .select('date')
      .eq('user_id', userId)
      .gte('date', week.start)
      .lte('date', week.end),
  ])

  const error = workoutsRes.error ?? foodRes.error
  if (error) {
    console.error('[getProgress] Query failed:', error.message)
    return null
  }
  const workouts = workoutsRes.data as StoredWorkout[]
  const foodDates = (foodRes.data as { date: string }[]).map((row) => row.date)

  // A week without entries reads differently for a new user than for one who
  // skipped it, and only then is it worth asking which it is.
  let hasEarlier = workouts.some((row) => row.date <= week.end)
  if (!hasEarlier && foodDates.length === 0) {
    const earlier = await Promise.all(
      (['food_logs', 'workout_logs'] as const).map((table) =>
        supabase.from(table).select('date').eq('user_id', userId).lt('date', week.start).limit(1)
      )
    )
    const failed = earlier.find((res) => res.error)?.error
    if (failed) {
      console.error('[getProgress] Query failed:', failed.message)
      return null
    }
    hasEarlier = earlier.some((res) => res.data!.length > 0)
  }

  return {
    recap: buildRecap(today, foodDates, workouts, hasEarlier),
    strength: buildStrength(workouts).filter((line) => line.points.length > 1),
  }
}
