'use server';

import { z } from 'zod';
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
import { BODY_UNITS, GYM_UNITS } from '@/lib/units';
import {
  calculateDailyTargets,
  goalFromPreferences,
  profileFromSettings,
  type UnitChange,
} from '@/lib/metrics/daily-targets';
import {
  preferencesColumn,
  refuseTargets,
  targetColumns,
  writeSettings,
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

  const details: UserSettingsUpdate = {
    gender: data.gender,
    age: data.age,
    height: data.height,
    weight: data.weight,
    activity_level: data.activityLevel,
  };

  if (data.goal !== undefined || data.targets) {
    return writeSettings(userId, (row) => {
      const goal = data.goal === undefined ? goalFromPreferences(row?.preferences) : data.goal;
      const refused = refuseTargets(data, goal, data.targets);
      if (refused) return { error: refused };
      return {
        values: {
          ...details,
          ...preferencesColumn(row, {
            goal: data.goal,
            ...(data.targets && { customTargets: false }),
          }),
          ...(data.targets && targetColumns(data.targets)),
        },
      };
    });
  }

  const { error } = await supabase
    .from('user_settings')
    .update(details)
    .eq('user_id', userId);

  if (error) {
    console.error('[updateUserSettings] Supabase error:', error.message);
    return { success: false, error: ActionError.SAVE_FAILED };
  }

  return { success: true };
}

const unitChangeSchema = z.object({
  bodyUnits: z.enum(BODY_UNITS).optional(),
  gymUnit: z.enum(GYM_UNITS).optional(),
});

/** Store which units to show. Weights and heights stay as they are, in kg and cm. */
export async function updateUnits(
  input: UnitChange
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const parsed = unitChangeSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: ActionError.VALIDATION_FAILED };

  return writeSettings(a.userId, (row) => ({
    values: { preferences: row?.preferences, ...preferencesColumn(row, parsed.data) },
  }));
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
  const columns = targetColumns(parsed.data);

  return writeSettings(userId, (row) => {
    const isStored = (other: { [key in keyof typeof columns]?: number | null } | null) =>
      (Object.keys(columns) as (keyof typeof columns)[]).every((key) => columns[key] === other?.[key]);
    const unchanged = isStored(row);
    const profile = profileFromSettings(row);
    const suggested =
      profile && calculateDailyTargets(profile, goalFromPreferences(row?.preferences));
    const customTargets = !suggested || !isStored(targetColumns(suggested));
    return {
      values: { ...columns, ...(!unchanged && preferencesColumn(row, { customTargets })) },
    };
  });
}
