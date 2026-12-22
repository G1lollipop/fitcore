'use server';

import type { z } from 'zod';
import { supabase } from '@/lib/supabaseClient';
import { Database } from '@/lib/database.types';
import { authedUserId } from '@/lib/auth/require-user';
import {
  firstZodError,
  onboardingDataSchema,
  suggestedTargetsSchema,
  typedTargetsSchema,
} from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import {
  calculateDailyTargets,
  goalFromPreferences,
  profileFromSettings,
} from '@/lib/metrics/daily-targets';
import {
  preferencesColumn,
  readStoredSettings,
  refuseTargets,
  targetColumns,
} from '@/lib/settings/goal-store';

type UserSettingsUpdate = Database['public']['Tables']['user_settings']['Update'];

const updateSettingsSchema = onboardingDataSchema.extend({
  /** New targets the user accepted along with these details. Left out: keep the old ones. */
  targets: suggestedTargetsSchema.optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

/**
 * Persist the edited body profile from the Settings panel (gender / age /
 * height / weight / activity) and the goal. The targets change only with
 * `targets`, the calculated ones the user accepted; they are checked here and
 * written together with the rest. Targets typed by hand have their own dialog on
 * the home overview (see `updateDietPlan`).
 */
export async function updateUserSettings(
  input: UpdateSettingsInput
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const parsed = updateSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }
  const data = parsed.data;

  const update: UserSettingsUpdate = {
    gender: data.gender,
    age: data.age,
    height: data.height,
    weight: data.weight,
    activity_level: data.activityLevel,
  };

  if (data.goal !== undefined || data.targets) {
    const stored = await readStoredSettings(userId);
    if (!stored.ok || !stored.row) return { success: false, error: ActionError.SAVE_FAILED };
    const goal = data.goal === undefined ? goalFromPreferences(stored.row.preferences) : data.goal;
    const refused = refuseTargets(data, goal, data.targets);
    if (refused) return { success: false, error: refused };
    Object.assign(
      update,
      preferencesColumn(stored.row, {
        goal: data.goal,
        ...(data.targets && { customTargets: false }),
      }),
      data.targets && targetColumns(data.targets)
    );
  }

  const { error } = await supabase
    .from('user_settings')
    .update(update)
    .eq('user_id', userId);

  if (error) {
    console.error('[updateUserSettings] Supabase error:', error.message);
    return { success: false, error: ActionError.SAVE_FAILED };
  }

  return { success: true };
}

export type UpdateDietPlanInput = z.infer<typeof typedTargetsSchema>;

/**
 * Persist the user's "diet plan" — their daily nutrition targets. Edited from
 * the home overview's targets dialog. Numbers other than the suggested ones are
 * marked as typed by hand.
 */
export async function updateDietPlan(
  input: UpdateDietPlanInput
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const parsed = typedTargetsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }
  const data = parsed.data;

  const stored = await readStoredSettings(userId);
  if (!stored.ok || !stored.row) return { success: false, error: ActionError.SAVE_FAILED };
  const { row } = stored;

  const columns = targetColumns(data);
  const unchanged = (Object.keys(columns) as (keyof typeof columns)[]).every(
    (key) => columns[key] === row[key]
  );
  const profile = profileFromSettings(row);
  const suggested =
    profile && targetColumns(calculateDailyTargets(profile, goalFromPreferences(row.preferences)));
  const customTargets = JSON.stringify(columns) !== JSON.stringify(suggested);
  const update: UserSettingsUpdate = {
    ...columns,
    ...(!unchanged && preferencesColumn(row, { customTargets })),
  };

  const { error } = await supabase
    .from('user_settings')
    .update(update)
    .eq('user_id', userId);

  if (error) {
    console.error('[updateDietPlan] Supabase error:', error.message);
    return { success: false, error: ActionError.SAVE_FAILED };
  }

  return { success: true };
}
