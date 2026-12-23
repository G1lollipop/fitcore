'use server';

import { supabase } from '@/lib/supabaseClient';
import { Database } from '@/lib/database.types';
import { createChatCompletion } from '@/lib/ai/chat-completion';
import { AI_FAST_MODELS, failoverReason } from '@/lib/ai/model';
import { ONBOARDING_SAFETY_RULES } from '@/lib/ai/safety-prompt';
import { authedUserId, getUserIdOrNull } from '@/lib/auth/require-user';
import { chargeGuestAiCredit, refundGuestAiCredit } from '@/lib/auth/guest-ai-credit';
import {
  onboardingDataSchema,
  suggestedTargetsSchema,
  typedTargetsSchema,
  firstZodError,
} from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import { BODY_UNITS, type BodyUnits } from '@/lib/units';
import { calculateDailyTargets, type Goal, type TargetNumbers } from '@/lib/metrics/daily-targets';
import {
  preferencesColumn,
  refuseTargets,
  targetColumns,
  writeSettings,
} from '@/lib/settings/goal-store';

export interface OnboardingData {
  gender: 'male' | 'female';
  age: number;
  height: number;
  weight: number;
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'heavy';
  /** `null` or left out: not chosen, which gives maintenance. */
  goal?: Goal | null;
}

const ACTIVITY_LABELS = {
  sedentary: 'Sedentary (little to no exercise)',
  light: 'Lightly active (exercise 1-3 days/week)',
  moderate: 'Moderately active (exercise 3-5 days/week)',
  heavy: 'Very active (exercise 6-7 days/week)',
};

/** A short AI tip, only when asked for: the targets never wait for it. It is not told the goal. */
export async function getNutritionTip(
  data: OnboardingData
): Promise<{ success: boolean; tip?: string; error?: string }> {
  // Calls the LLM, so it must not be reachable without a session.
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const parsed = onboardingDataSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }
  // The same check as on the page, which offers a tip only beside a suggestion.
  const targets = calculateDailyTargets(data, data.goal ?? null);
  if (!targets) return { success: false, error: ActionError.VALIDATION_FAILED };
  const { bmr, maintenance: tdee } = targets;

  const refusal = await chargeGuestAiCredit(a.userId, a.isGuest);
  if (refusal) return { success: false, error: refusal };

  try {
    const prompt = `You are a professional nutritionist and fitness coach. Based on the user info below, give a short (under 60 words) personalized nutrition tip.

User info:
- Gender: ${data.gender === 'male' ? 'Male' : 'Female'}
- Age: ${data.age}
- Height: ${data.height} cm
- Weight: ${data.weight} kg
- Activity level: ${ACTIVITY_LABELS[data.activityLevel]}
- BMR: ${bmr} kcal
- TDEE: ${tdee} kcal

Requirements:
1. Concise and friendly, in English
2. You may include a small fitness tip or encouragement
3. Don't restate the numbers — give advice directly

${ONBOARDING_SAFETY_RULES}`;

    const response = await createChatCompletion(AI_FAST_MODELS, {
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 200,
    });

    const tip = response.choices[0]?.message?.content?.trim();
    return tip ? { success: true, tip } : { success: false, error: ActionError.AI_PARSE_EMPTY };
  } catch (error) {
    console.error('[getNutritionTip] Error:', error);
    if (failoverReason(error) !== null) await refundGuestAiCredit(a.userId, a.isGuest);
    return { success: false, error: ActionError.AI_UNAVAILABLE };
  }
}

/**
 * Store the profile, the goal and the targets the user accepted, in one write.
 * Suggested targets are worked out here again, and other numbers are refused
 * unless the user typed them (`custom`), which follow the same limits as the
 * targets dialog. `bodyUnits` is what a new user starts with, or a switch made
 * on the page; left out, the units stay as they are.
 */
export async function saveOnboardingData(
  data: OnboardingData,
  targets: TargetNumbers,
  { custom = false, bodyUnits }: { custom?: boolean; bodyUnits?: BodyUnits } = {}
): Promise<{ success: boolean; error?: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const parsedData = onboardingDataSchema.safeParse(data);
  if (!parsedData.success) {
    return { success: false, error: firstZodError(parsedData.error) };
  }
  const parsedTargets = (custom === true ? typedTargetsSchema : suggestedTargetsSchema).safeParse(
    targets
  );
  if (!parsedTargets.success) {
    return { success: false, error: firstZodError(parsedTargets.error) };
  }
  if (bodyUnits !== undefined && !BODY_UNITS.includes(bodyUnits)) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }
  const { goal } = parsedData.data;
  const refused = refuseTargets(
    parsedData.data,
    goal ?? null,
    custom === true ? undefined : parsedTargets.data
  );
  if (refused) return { success: false, error: refused };

  try {
    return await writeSettings(
      userId,
      (row) => ({
        values: {
          ...preferencesColumn(row, { goal, customTargets: custom === true, bodyUnits }),
          gender: data.gender,
          age: data.age,
          height: data.height,
          weight: data.weight,
          activity_level: data.activityLevel,
          ...targetColumns(parsedTargets.data),
        },
      }),
      { create: true }
    );
  } catch (error) {
    console.error('[saveOnboardingData] Error:', error);
    return { success: false, error: ActionError.SAVE_FAILED };
  }
}

type UserSettingsRow = Database['public']['Tables']['user_settings']['Row'];

/**
 * The user's settings row; `null` only when there is none. A read that failed
 * throws, so that no form takes it for a user without a profile or targets.
 */
export async function getUserSettings(): Promise<UserSettingsRow | null> {
  const userId = await getUserIdOrNull();
  if (!userId) throw new Error(ActionError.UNAUTHORIZED);

  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('[getUserSettings] Read error:', error.message);
    throw new Error('Could not read the user settings');
  }

  return data;
}
