'use server';

import { supabase } from '@/lib/supabaseClient';
import { authedUserId } from '@/lib/auth/require-user';
import { dietLogInputSchema, firstZodError } from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats';
import { isDateStr } from '@/lib/utils/date';
import { resolveLogWhen, type LogMove } from '@/lib/utils/log-when';
import type { Json } from '@/lib/database.types';
import type { DietLogItem } from './types';

/**
 * Replaces an existing `food_logs` row's nutrition values in place, then
 * recomputes the daily_stats aggregate cache for that row's date. With `move` the
 * entry also gets that day and time, and both days are added up again; without it
 * its time stays exactly as stored.
 *
 * `next.meal` replaces the foods of a photographed meal. Without it they stay, and are
 * fitted to the new numbers when the meal is opened.
 *
 * Used by the food editor (Today, "Today's meals", Record) and by the portion
 * buttons of a meal photo's result.
 */
export async function updateDietLog(
  originalId: string,
  next: DietLogItem,
  move?: LogMove
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  if (!originalId) return { success: false, error: ActionError.MISSING_ORIGINAL_ID };

  const parsed = dietLogInputSchema.safeParse(next);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }

  const { food_name, calories, protein, carbs, fat } = parsed.data;

  // A move changes two days. The stored one is read first, because the update
  // only answers with the new one.
  const moved = move && resolveLogWhen(move);
  if (moved && !moved.ok) return { success: false, error: moved.error };
  let storedDate: string | undefined;
  if (moved) {
    const { data: stored, error: readError } = await supabase
      .from('food_logs')
      .select('date')
      .eq('id', originalId)
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) {
      console.error('[updateDietLog] Read error:', readError.message);
      return { success: false, error: ActionError.DB_UPDATE_FAILED };
    }
    if (!stored) return { success: false, error: ActionError.ORIGINAL_RECORD_GONE };
    storedDate = stored.date;
  }

  const { data: updated, error: updateError } = await supabase
    .from('food_logs')
    .update({
      food_name,
      calories,
      protein,
      carbs,
      fat,
      ...(parsed.data.meal && { meal: parsed.data.meal as unknown as Json }),
      ...(moved && { date: moved.date, logged_at: moved.loggedAt }),
    })
    .eq('id', originalId)
    .eq('user_id', userId)
    .select('id, date');

  if (updateError) {
    console.error('[updateDietLog] Update error:', updateError.message);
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
