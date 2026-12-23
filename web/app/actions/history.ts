'use server';

import { supabase } from '@/lib/supabaseClient';
import { getUserIdOrNull } from '@/lib/auth/require-user';
import { addDays, isDateStr } from '@/lib/utils/date';
import { goalsFromSettings, type GoalColumns, type NutritionGoals } from '@/lib/metrics/goals';
import type { DietLogItem, WorkoutLogItem } from './types';

/**
 * Longest inclusive range one call may ask for. The Record tab preloads 7
 * days; the cap keeps a hand-crafted request from making the server walk (and
 * return) an arbitrarily large calendar.
 */
const MAX_RANGE_DAYS = 92;

/**
 * Every calendar day in an inclusive range, or null when the range is
 * malformed, reversed or longer than {@link MAX_RANGE_DAYS}. Pure date-string
 * arithmetic, so the keys match the `date` column in any server time zone.
 */
function daysInRange(startStr: string, endStr: string): string[] | null {
  if (!isDateStr(startStr) || !isDateStr(endStr) || startStr > endStr) return null;
  const days: string[] = [];
  for (let day = startStr; day <= endStr; day = addDays(day, 1)) {
    if (days.length === MAX_RANGE_DAYS) return null;
    days.push(day);
  }
  return days;
}

/** Targets from a settings read; one that failed is not a user without targets. */
function readGoals(res: {
  data: Partial<GoalColumns> | null;
  error: { message: string } | null;
}): NutritionGoals | null {
  if (res.error) {
    console.error('[history] Could not read the targets:', res.error.message);
    return null;
  }
  return goalsFromSettings(res.data);
}

export interface NutritionDayData {
  /** `null`: could not be read. A user without targets gets the defaults. */
  goals: NutritionGoals | null;
  dietLogs: DietLogItem[];
}

/**
 * Diet logs + macro goals for an arbitrary date, scoped to the signed-in user.
 *
 * With the anon key removed from the browser, all data access flows through
 * here so the server can enforce ownership.
 *
 * `null` when the day could not be read; a day without entries is returned.
 */
export async function getNutritionByDate(dateStr: string): Promise<NutritionDayData | null> {
  const userId = await getUserIdOrNull();
  if (!userId || !isDateStr(dateStr)) {
    return null;
  }

  const [settingsRes, logsRes] = await Promise.all([
    supabase
      .from('user_settings')
      .select('target_calories, target_protein, target_carbs, target_fat')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('food_logs')
      .select('id, food_name, calories, protein, carbs, fat, logged_at, meal')
      .eq('user_id', userId)
      .eq('date', dateStr)
      .order('logged_at', { ascending: true }),
  ]);

  if (logsRes.error) {
    console.error('[getNutritionByDate] Query failed:', logsRes.error.message);
    return null;
  }
  const goals = readGoals(settingsRes);

  const dietLogs = (logsRes.data as DietLogItem[] | null) ?? [];

  return { goals, dietLogs };
}

/**
 * Batch fetch nutrition for an inclusive date range. Used by the Record page to
 * preload the last 7 days in one round-trip so the trend charts and day-to-day
 * navigation are instant.
 *
 * `{}` when the range could not be read; otherwise every day in it is there.
 */
export async function getNutritionRange(
  startStr: string,
  endStr: string
): Promise<Record<string, NutritionDayData>> {
  const userId = await getUserIdOrNull();
  const days = daysInRange(startStr, endStr);
  if (!userId || !days) {
    return {};
  }

  const [settingsRes, logsRes] = await Promise.all([
    supabase
      .from('user_settings')
      .select('target_calories, target_protein, target_carbs, target_fat')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('food_logs')
      .select('id, date, food_name, calories, protein, carbs, fat, logged_at, meal')
      .eq('user_id', userId)
      .gte('date', startStr)
      .lte('date', endStr)
      .order('date', { ascending: true })
      .order('logged_at', { ascending: true }),
  ]);

  if (logsRes.error) {
    console.error('[getNutritionRange] Query failed:', logsRes.error.message);
    return {};
  }
  const goals = readGoals(settingsRes);

  const grouped: Record<string, NutritionDayData> = {};
  for (const row of (logsRes.data ?? []) as (DietLogItem & { date: string })[]) {
    const { date, ...log } = row;
    if (!date) continue;
    (grouped[date] ??= { goals, dietLogs: [] }).dietLogs.push(log as DietLogItem);
  }

  // Ensure every day in the requested range has an entry so callers can render
  // zeros without extra round-trips.
  for (const day of days) {
    grouped[day] ??= { goals, dietLogs: [] };
  }

  return grouped;
}

/**
 * Workout logs grouped by date over an inclusive [start, end] range, scoped to
 * the signed-in user. `{}` when the range could not be read.
 */
export async function getWorkoutHistory(
  startStr: string,
  endStr: string
): Promise<Record<string, WorkoutLogItem[]>> {
  const userId = await getUserIdOrNull();
  const days = daysInRange(startStr, endStr);
  if (!userId || !days) {
    return {};
  }

  const { data, error } = await supabase
    .from('workout_logs')
    .select('id, date, workout_name, sets, duration_minutes, calories_burned, plan_id, day_id, session_revision, logged_at')
    .eq('user_id', userId)
    .gte('date', startStr)
    .lte('date', endStr)
    .order('logged_at', { ascending: true });

  if (error) {
    console.error('[getWorkoutHistory] Query failed:', error.message);
    return {};
  }

  const grouped: Record<string, WorkoutLogItem[]> = {};
  for (const row of data ?? []) {
    const { date, ...log } = row;
    if (!date) continue;
    (grouped[date] ??= []).push(log as WorkoutLogItem);
  }

  // Ensure every day in the requested range has an entry so callers can render
  // zeros without extra round-trips.
  for (const day of days) {
    grouped[day] ??= [];
  }

  return grouped;
}
