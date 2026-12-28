'use server';

import { z } from 'zod';
import { authedUserId } from '@/lib/auth/require-user';
import { ActionError } from '@/lib/errors';
import type { Json } from '@/lib/database.types';
import { deleteEntry, holds, insertEntry, updateEntry } from '@/lib/log-entries';
import { getTodayDate, resolveLogTimestamp } from '@/lib/utils/date';
import { resolveLogWhen, type LogMove } from '@/lib/utils/log-when';
import { restoreFoodSchema } from '@/lib/validation/restore';
import { dietLogInputSchema, firstZodError } from '@/lib/validation/schemas';
import type { DietLogItem } from './types';

type Saved = { success: boolean; data?: DietLogItem; error?: string };

/**
 * Store a food the user confirmed: from a photo, typed in by hand or one they eat often.
 *
 * `dateStr` puts it on that day, for an entry made in Record. Without it the entry is
 * for today, at its own `logged_at`. `time` (`HH:MM`, app time zone) is the time the user
 * chose on `dateStr`: such a day and time are stored exactly or refused.
 *
 * Sent again with the same id, after a lost answer, it is confirmed and not stored twice.
 */
export async function saveDietLog(item: DietLogItem, dateStr?: string, time?: string): Promise<Saved> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (!item) return { success: false, error: ActionError.MISSING_FOOD_DATA };

  const parsed = dietLogInputSchema.safeParse(item);
  if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
  if (item.id !== undefined && !z.guid().safeParse(item.id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }
  const { food_name, calories, protein, carbs, fat, meal } = parsed.data;
  const values = { food_name, calories, protein, carbs, fat };

  const chosen = time === undefined ? undefined : resolveLogWhen({ date: dateStr ?? '', time });
  if (chosen && !chosen.ok) return { success: false, error: chosen.error };
  const { date, loggedAt } =
    chosen ??
    (dateStr
      ? resolveLogTimestamp(dateStr)
      : { date: getTodayDate(), loggedAt: item.logged_at });

  const saved = await insertEntry(
    'food_logs',
    a.userId,
    { id: item.id, date, ...values, logged_at: loggedAt, ...(meal && { meal: meal as unknown as Json }) },
    holds(values, chosen?.loggedAt)
  );
  return saved.success ? { success: true, data: saved.data } : saved;
}

/**
 * Replace a food's values. With `move` it also gets that day and time; without it both
 * stay exactly as stored.
 *
 * `next.meal` replaces the foods of a photographed meal. Without it they stay, and are
 * fitted to the new numbers when the meal is opened.
 */
export async function updateDietLog(
  originalId: string,
  next: DietLogItem,
  move?: LogMove
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const parsed = dietLogInputSchema.safeParse(next);
  if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
  const { food_name, calories, protein, carbs, fat, meal } = parsed.data;
  const values = { food_name, calories, protein, carbs, fat, ...(meal && { meal: meal as unknown as Json }) };
  return updateEntry('food_logs', a.userId, originalId, values, move);
}

/** `data` and `date` are the entry and its day as stored, which is what an Undo has to bring back. */
export async function deleteDietLog(logId: string): Promise<Saved & { date?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (!logId) return { success: false, error: ActionError.MISSING_PARAMS };
  return deleteEntry('food_logs', a.userId, logId);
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
): Promise<Saved> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (expectedUserId !== a.userId) return { success: false, error: ActionError.DIFFERENT_USER };

  const parsed = restoreFoodSchema.safeParse({ ...log, date });
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED };
  const restored = await insertEntry('food_logs', a.userId, parsed.data);
  return restored.success ? { success: true, data: restored.data } : restored;
}
