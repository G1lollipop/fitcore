'use server';

import { supabase } from '@/lib/supabaseClient';
import { authedUserId } from '@/lib/auth/require-user';
import { ActionError } from '@/lib/errors';
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats';
import { restoreFoodSchema } from '@/lib/validation/restore';
import type { DietLogItem } from './types';

const FOOD_COLUMNS = 'id, date, food_name, calories, protein, carbs, fat, logged_at, meal';

/** `data` and `date` are the entry and its day as stored, which is what an Undo has to bring back. */
export async function deleteDietLog(
  logId: string
): Promise<{ success: boolean; data?: DietLogItem; date?: string; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  if (!logId) {
    return { success: false, error: ActionError.MISSING_PARAMS };
  }

  const { data: deleted, error: deleteError } = await supabase
    .from('food_logs')
    .delete()
    .eq('id', logId)
    .eq('user_id', userId)
    .select(FOOD_COLUMNS);

  if (deleteError) {
    console.error('[deleteDietLog] Delete error:', deleteError.message);
    return { success: false, error: ActionError.DB_DELETE_FAILED };
  }

  if (!deleted || deleted.length === 0) {
    return { success: false, error: ActionError.RECORD_NOT_FOUND };
  }

  const { date, ...data } = deleted[0];
  await recomputeDailyStats(userId, date);

  return { success: true, data: data as DietLogItem, date };
}

/**
 * Put a deleted entry back on its day with the same id, time and values.
 *
 * Safe to repeat: when the entry is already there (an earlier try whose answer
 * was lost, or a delete that never happened), the stored one is confirmed.
 *
 * `expectedUserId` is who deleted it. It only refuses an Undo that outlived a
 * change of user: the row is always written for the signed-in one.
 */
export async function restoreDietLog(
  log: DietLogItem,
  date: string,
  expectedUserId: string
): Promise<{ success: boolean; data?: DietLogItem; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  if (expectedUserId !== userId) return { success: false, error: ActionError.DIFFERENT_USER };

  const parsed = restoreFoodSchema.safeParse({ ...log, date });
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED };

  const { error } = await supabase.from('food_logs').insert({ ...parsed.data, user_id: userId });
  if (error && error.code !== '23505') {
    console.error('[restoreDietLog] Insert error:', error.message);
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  const { date: storedDate, ...restored } = parsed.data;
  if (!error) {
    await recomputeDailyStats(userId, storedDate);
    return { success: true, data: restored };
  }

  const { data: stored } = await supabase
    .from('food_logs')
    .select(FOOD_COLUMNS)
    .eq('id', restored.id)
    .eq('user_id', userId)
    .maybeSingle();
  if (!stored) return { success: false, error: ActionError.DB_INSERT_FAILED };
  const { date: day, ...data } = stored;
  await recomputeDailyStats(userId, day);
  return { success: true, data: data as DietLogItem };
}
