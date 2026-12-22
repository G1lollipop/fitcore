'use server';

import { z } from 'zod';
import { supabase } from '@/lib/supabaseClient';
import { isDateStr, resolveLogTimestamp } from '@/lib/utils/date';
import { resolveLogWhen, type LogMove } from '@/lib/utils/log-when';
import { authedUserId } from '@/lib/auth/require-user';
import { ActionError } from '@/lib/errors';
import { isTrainingSession } from '@/lib/metrics/training-session';
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats';
import { restoreWorkoutSchema } from '@/lib/validation/restore';
import { workoutLogInputSchema, firstZodError } from '@/lib/validation/schemas';
import type { WorkoutLogItem } from './types';

const WORKOUT_COLUMNS =
  'id, date, workout_name, sets, duration_minutes, calories_burned, logged_at';

/**
 * Replaces an existing `workout_logs` row's fields in place, then recomputes
 * the daily_stats aggregate cache for that row's date. Mirrors updateDietLog:
 * a manual numeric edit (no AI re-parse), scoped to the owning user.
 *
 * With `move` the workout also gets that day and time. Its sets hang off its id and
 * take their day from it, so they move along. For a workout trained in the app the
 * database then closes the session, as after any other edit here.
 */
export async function updateWorkoutLog(
  originalId: string,
  next: Pick<WorkoutLogItem, 'workout_name' | 'sets' | 'duration_minutes' | 'calories_burned'>,
  move?: LogMove
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  if (!originalId) return { success: false, error: ActionError.MISSING_ORIGINAL_ID };

  const parsed = workoutLogInputSchema.safeParse(next);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }

  // A move changes two days. The stored one is read first, because the update
  // only answers with the new one.
  const moved = move && resolveLogWhen(move);
  if (moved && !moved.ok) return { success: false, error: moved.error };
  let storedDate: string | undefined;
  if (moved) {
    const { data: stored, error: readError } = await supabase
      .from('workout_logs')
      .select('date')
      .eq('id', originalId)
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) {
      console.error('[updateWorkoutLog] Read error:', readError.message);
      return { success: false, error: ActionError.DB_UPDATE_FAILED };
    }
    if (!stored) return { success: false, error: ActionError.ORIGINAL_RECORD_GONE };
    storedDate = stored.date;
  }

  const { data: updated, error: updateError } = await supabase
    .from('workout_logs')
    .update({
      workout_name: parsed.data.workout_name,
      sets: parsed.data.sets,
      duration_minutes: parsed.data.duration_minutes,
      calories_burned: parsed.data.calories_burned,
      ...(moved && { date: moved.date, logged_at: moved.loggedAt }),
    })
    .eq('id', originalId)
    .eq('user_id', userId)
    .select('id, date');

  if (updateError) {
    console.error('[updateWorkoutLog] Update error:', updateError.message);
    return { success: false, error: ActionError.DB_UPDATE_FAILED };
  }

  if (!updated || updated.length === 0) {
    return { success: false, error: ActionError.ORIGINAL_RECORD_GONE };
  }

  // `move.from` too: an earlier try may have moved the entry and then been cut off
  // before that day was added up again.
  const days = new Set([updated[0].date, storedDate, isDateStr(move?.from) ? move.from : undefined]);
  for (const day of days) if (day) await recomputeDailyStats(userId, day);

  return { success: true };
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
): Promise<{ success: boolean; data?: WorkoutLogItem; date?: string; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  if (!logId) {
    return { success: false, error: ActionError.MISSING_PARAMS };
  }

  if (!withSets) {
    const { data: found, error: readError } = await supabase
      .from('workout_logs')
      .select('plan_id, session_revision, workout_set_logs(id)')
      .eq('id', logId)
      .eq('user_id', userId)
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

  const { data: deleted, error: deleteError } = await supabase
    .from('workout_logs')
    .delete()
    .eq('id', logId)
    .eq('user_id', userId)
    .select(WORKOUT_COLUMNS);

  if (deleteError) {
    console.error('[deleteWorkoutLog] Delete error:', deleteError.message);
    return { success: false, error: ActionError.DB_DELETE_FAILED };
  }

  if (!deleted || deleted.length === 0) {
    return { success: false, error: ActionError.RECORD_NOT_FOUND };
  }

  const { date, ...data } = deleted[0];
  await recomputeDailyStats(userId, date);

  return { success: true, data, date };
}

/**
 * Put a deleted workout without sets back on its day with the same id, time and
 * values. Safe to repeat and only for `expectedUserId`, like `restoreDietLog`.
 */
export async function restoreWorkoutLog(
  log: WorkoutLogItem,
  date: string,
  expectedUserId: string
): Promise<{ success: boolean; data?: WorkoutLogItem; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  if (expectedUserId !== userId) return { success: false, error: ActionError.DIFFERENT_USER };

  const parsed = restoreWorkoutSchema.safeParse({ ...log, date });
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED };

  const { error } = await supabase
    .from('workout_logs')
    .insert({ ...parsed.data, user_id: userId });
  if (error && error.code !== '23505') {
    console.error('[restoreWorkoutLog] Insert error:', error.message);
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  const { date: storedDate, ...restored } = parsed.data;
  if (!error) {
    await recomputeDailyStats(userId, storedDate);
    return { success: true, data: restored };
  }

  const { data: stored } = await supabase
    .from('workout_logs')
    .select(WORKOUT_COLUMNS)
    .eq('id', restored.id)
    .eq('user_id', userId)
    .maybeSingle();
  if (!stored) return { success: false, error: ActionError.DB_INSERT_FAILED };
  const { date: day, ...data } = stored;
  await recomputeDailyStats(userId, day);
  return { success: true, data };
}

/**
 * Inserts a single manually-entered workout row (no AI parsing), then
 * recomputes the daily_stats aggregate. Mirrors `saveDietLog` for the food
 * side: the structured create-mode dialog builds the fields and this persists
 * them. An optional `dateStr` back-dates the row (historical-day editing) via
 * `resolveLogTimestamp`; `time` is the time chosen on it, as in `saveDietLog`.
 *
 * `id` is made by the form and stays the same when it tries again, so a save
 * whose answer was lost is confirmed instead of stored twice.
 */
export async function createWorkoutLog(
  id: string,
  input: Pick<WorkoutLogItem, 'workout_name' | 'sets' | 'duration_minutes' | 'calories_burned'>,
  dateStr?: string,
  time?: string
): Promise<{ success: boolean; data?: WorkoutLogItem; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const parsed = workoutLogInputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }

  if (!z.uuid().safeParse(id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }

  const chosen = time === undefined ? undefined : resolveLogWhen({ date: dateStr ?? '', time });
  if (chosen && !chosen.ok) return { success: false, error: chosen.error };
  const { date, loggedAt } = chosen ?? resolveLogTimestamp(dateStr);
  const row: WorkoutLogItem = {
    id,
    workout_name: parsed.data.workout_name,
    sets: parsed.data.sets,
    duration_minutes: parsed.data.duration_minutes,
    calories_burned: parsed.data.calories_burned,
    logged_at: loggedAt,
  };

  const { error: insertError } = await supabase.from('workout_logs').insert({
    id: row.id,
    user_id: userId,
    date,
    workout_name: row.workout_name,
    sets: row.sets,
    duration_minutes: row.duration_minutes,
    calories_burned: row.calories_burned,
    logged_at: row.logged_at,
  });

  // The id is already stored: confirm it if it is the user's own entry with the
  // same content, otherwise refuse (as `saveDietLog` does).
  if (insertError?.code === '23505') {
    const { data: stored } = await supabase
      .from('workout_logs')
      .select('id, date, workout_name, sets, duration_minutes, calories_burned, logged_at')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    const same = (['workout_name', 'sets', 'duration_minutes', 'calories_burned'] as const).every(
      (field) => stored?.[field] === row[field]
    );
    // Another time was chosen since: the form then updates the stored entry.
    const sameTime =
      !chosen || (stored && Date.parse(stored.logged_at) === Date.parse(chosen.loggedAt));
    if (stored && same && sameTime) {
      const { date: storedDate, ...data } = stored;
      await recomputeDailyStats(userId, storedDate);
      return { success: true, data };
    }
  }

  if (insertError) {
    console.error('[createWorkoutLog] Insert error:', insertError.message);
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  await recomputeDailyStats(userId, date);

  return { success: true, data: row };
}
