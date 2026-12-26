'use server';

import { z } from 'zod';
import { supabase } from '@/lib/supabaseClient';
import { getTodayDate, resolveLogTimestamp } from '@/lib/utils/date';
import { resolveLogWhen } from '@/lib/utils/log-when';
import { authedUserId } from '@/lib/auth/require-user';
import { dietLogInputSchema, firstZodError } from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats';
import type { Json } from '@/lib/database.types';
import type { DietLogItem } from './types';

/**
 * Persists a pre-parsed DietLogItem as a `food_logs` row, then recomputes the
 * daily_stats aggregate cache.
 *
 * A single write path shared by the parse-then-confirm surfaces (photo vision,
 * manual entry). The "parse first,
 * confirm, then save" pattern used by the photo flow needs this split:
 * parsing returns the item to the UI for review; saving happens only after
 * the user confirms.
 *
 * Also backs the manual structured-entry path: passing an optional `dateStr`
 * back-dates the row to that
 * calendar day via `resolveLogTimestamp`, so a manual food entry lands on the
 * day the user is viewing in History. When omitted, the row keeps the
 * caller-supplied `logged_at` on today (photo / vision paths).
 *
 * `time` (`HH:MM`, app time zone) is the time the user chose on `dateStr`. Such a
 * day and time are stored exactly or refused.
 */
export async function saveDietLog(
  item: DietLogItem,
  dateStr?: string,
  time?: string
): Promise<{ success: boolean; data?: DietLogItem; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  if (!item) return { success: false, error: ActionError.MISSING_FOOD_DATA };

  const parsed = dietLogInputSchema.safeParse(item);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }
  if (item.id !== undefined && !z.guid().safeParse(item.id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }
  const { food_name, calories, protein, carbs, fat } = parsed.data;
  const values = { food_name, calories, protein, carbs, fat };

  // Back-date when a target day is supplied; otherwise keep today + the
  // caller's precise timestamp (preserves existing photo-flow behavior).
  const chosen = time === undefined ? undefined : resolveLogWhen({ date: dateStr ?? '', time });
  if (chosen && !chosen.ok) return { success: false, error: chosen.error };
  const { date, loggedAt } =
    chosen ??
    (dateStr
      ? resolveLogTimestamp(dateStr)
      : { date: getTodayDate(), loggedAt: item.logged_at });

  const { error: insertError } = await supabase.from('food_logs').insert({
    id: item.id,
    user_id: userId,
    date,
    ...values,
    logged_at: loggedAt,
    ...(parsed.data.meal && { meal: parsed.data.meal as unknown as Json }),
  });

  // The id is already stored: this repeats a save whose answer was lost. Confirm
  // it if it is the user's own entry with the same content, otherwise refuse.
  if (insertError?.code === '23505') {
    const { data: stored } = await supabase
      .from('food_logs')
      .select('id, date, food_name, calories, protein, carbs, fat, logged_at, meal')
      .eq('id', item.id)
      .eq('user_id', userId)
      .maybeSingle();
    const same = (['food_name', 'calories', 'protein', 'carbs', 'fat'] as const).every(
      (field) => stored?.[field] === values[field]
    );
    // Another time was chosen since: the form then updates the stored entry.
    const sameTime =
      !chosen || (stored && Date.parse(stored.logged_at) === Date.parse(chosen.loggedAt));
    if (stored && same && sameTime) {
      const { date: storedDate, ...data } = stored;
      await recomputeDailyStats(userId, storedDate);
      return { success: true, data: data as DietLogItem };
    }
  }

  if (insertError) {
    console.error('[saveDietLog] Insert error:', insertError.message);
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  await recomputeDailyStats(userId, date);

  return { success: true, data: { ...item, ...values, logged_at: loggedAt } };
}
