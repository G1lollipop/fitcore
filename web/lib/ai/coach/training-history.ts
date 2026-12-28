import 'server-only'

import { HISTORY_MAX_WORKOUTS } from '@/lib/ai/coach-limits'
import type { StoredWorkout as WorkoutWithSets } from '@/lib/metrics/training-history'
import { supabase } from '@/lib/supabaseClient'

/** A finished workout. One that was typed in, not trained in the app, has no sets. */
export type StoredWorkout = WorkoutWithSets & {
  workout_name: string
  duration_minutes: number | null
}

/**
 * The user's workouts with their sets, newest first. `userId` comes from the
 * session, never from the model. `workout_set_logs` has no `user_id` and this
 * client is not held back by row level security, so the read starts from the
 * user's own `workout_logs`. `null` when it failed.
 */
export async function readWorkouts(
  userId: string,
  signal: AbortSignal
): Promise<StoredWorkout[] | null> {
  const { data, error } = await supabase
    .from('workout_logs')
    .select(
      'date, logged_at, workout_name, duration_minutes, workout_set_logs(exercise_name, set_number, weight_kg, reps)'
    )
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('logged_at', { ascending: false })
    .limit(HISTORY_MAX_WORKOUTS)
    .abortSignal(signal)

  if (error) {
    console.error('[readWorkouts] Query failed:', error.message)
    return null
  }
  return data as StoredWorkout[]
}
