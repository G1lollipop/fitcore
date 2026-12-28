'use server';

import { z } from 'zod';
import { authedUserId } from '@/lib/auth/require-user';
import { ActionError } from '@/lib/errors';
import { deleteEntry, holds, insertEntry, updateEntry } from '@/lib/log-entries';
import { isTrainingSession } from '@/lib/metrics/training-session';
import { supabase } from '@/lib/supabaseClient';
import { resolveLogTimestamp } from '@/lib/utils/date';
import { resolveLogWhen, type LogMove } from '@/lib/utils/log-when';
import { restoreWorkoutSchema } from '@/lib/validation/restore';
import { firstZodError, workoutLogInputSchema } from '@/lib/validation/schemas';
import type { WorkoutLogItem } from './types';

type Saved = { success: boolean; data?: WorkoutLogItem; error?: string };
type WorkoutValues = Pick<
  WorkoutLogItem,
  'workout_name' | 'sets' | 'duration_minutes' | 'calories_burned'
>;

/**
 * Store a workout typed in by hand. `dateStr` puts it on that day, and `time` is the time
 * chosen on it, as in `saveDietLog`.
 *
 * `id` is made by the form and stays the same when it tries again, so a save
 * whose answer was lost is confirmed instead of stored twice.
 */
export async function createWorkoutLog(
  id: string,
  input: WorkoutValues,
  dateStr?: string,
  time?: string
): Promise<Saved> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const parsed = workoutLogInputSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
  if (!z.uuid().safeParse(id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }
  const { workout_name, sets, duration_minutes, calories_burned } = parsed.data;
  const values = { workout_name, sets, duration_minutes, calories_burned };

  const chosen = time === undefined ? undefined : resolveLogWhen({ date: dateStr ?? '', time });
  if (chosen && !chosen.ok) return { success: false, error: chosen.error };
  const { date, loggedAt } = chosen ?? resolveLogTimestamp(dateStr);

  const saved = await insertEntry(
    'workout_logs',
    a.userId,
    { id, date, ...values, logged_at: loggedAt },
    holds(values, chosen?.loggedAt)
  );
  return saved.success ? { success: true, data: saved.data } : saved;
}

/**
 * Replace a workout's values by hand. With `move` it also gets that day and time. Its sets
 * hang off its id and take their day from it, so they move along. For a workout trained in
 * the app the database then closes the session, as after any other edit here.
 */
export async function updateWorkoutLog(
  originalId: string,
  next: WorkoutValues,
  move?: LogMove
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const parsed = workoutLogInputSchema.safeParse(next);
  if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
  const { workout_name, sets, duration_minutes, calories_burned } = parsed.data;
  const values = { workout_name, sets, duration_minutes, calories_burned };
  return updateEntry('workout_logs', a.userId, originalId, values, move);
}

/**
 * Delete one workout. `data` and `date` are the entry and its day as stored, for an Undo.
 *
 * A workout trained in the app also loses its sets, and cannot be restored: the
 * sets go with the row, and the database closes the session for good. It is
 * refused with `WORKOUT_HAS_SETS` until the user has confirmed (`withSets`),
 * whatever the page knew about it.
 */
export async function deleteWorkoutLog(
  logId: string,
  withSets = false
): Promise<Saved & { date?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (!logId) return { success: false, error: ActionError.MISSING_PARAMS };

  if (!withSets) {
    const { data: found, error: readError } = await supabase
      .from('workout_logs')
      .select('plan_id, session_revision, workout_set_logs(id)')
      .eq('id', logId)
      .eq('user_id', a.userId)
      .limit(1, { referencedTable: 'workout_set_logs' })
      .maybeSingle();
    if (readError) {
      console.error('[deleteWorkoutLog] Read error:', readError.message);
      return { success: false, error: ActionError.DB_DELETE_FAILED };
    }
    if (found && (isTrainingSession(found) || found.workout_set_logs.length > 0)) {
      return { success: false, error: ActionError.WORKOUT_HAS_SETS };
    }
  }
  return deleteEntry('workout_logs', a.userId, logId);
}

/**
 * Put a deleted workout without sets back on its day with the same id, time and
 * values. Safe to repeat and only for `expectedUserId`, like `restoreDietLog`.
 */
export async function restoreWorkoutLog(
  log: WorkoutLogItem,
  date: string,
  expectedUserId: string
): Promise<Saved> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (expectedUserId !== a.userId) return { success: false, error: ActionError.DIFFERENT_USER };

  const parsed = restoreWorkoutSchema.safeParse({ ...log, date });
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED };
  const restored = await insertEntry('workout_logs', a.userId, parsed.data);
  return restored.success ? { success: true, data: restored.data } : restored;
}
