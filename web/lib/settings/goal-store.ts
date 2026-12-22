import 'server-only'

import type { Database } from '@/lib/database.types'
import { ActionError } from '@/lib/errors'
import {
  calculateDailyTargets,
  changePreferences,
  deficitBlock,
  sameTargets,
  type Goal,
  type PreferenceChange,
  type TargetNumbers,
  type TargetProfile,
} from '@/lib/metrics/daily-targets'
import { supabase } from '@/lib/supabaseClient'

type Settings = Database['public']['Tables']['user_settings']
const STORED_COLUMNS = `gender, age, height, weight, activity_level, preferences,
  target_calories, target_protein, target_carbs, target_fat` as const
export type StoredSettings = Pick<
  Settings['Row'],
  | 'gender'
  | 'age'
  | 'height'
  | 'weight'
  | 'activity_level'
  | 'preferences'
  | 'target_calories'
  | 'target_protein'
  | 'target_carbs'
  | 'target_fat'
>

/** The row as stored (`null`: none), read before a write so the other preferences are kept. */
export async function readStoredSettings(
  userId: string
): Promise<{ ok: true; row: StoredSettings | null } | { ok: false }> {
  const { data, error } = await supabase
    .from('user_settings')
    .select(STORED_COLUMNS)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    console.error('[readStoredSettings] Read error:', error.message)
    return { ok: false }
  }
  return { ok: true, row: data }
}

/** The `preferences` column for a write; nothing when they stay as they are. */
export function preferencesColumn(
  row: Pick<StoredSettings, 'preferences'> | null,
  change: PreferenceChange
): Pick<Settings['Update'], 'preferences'> {
  const preferences = changePreferences(row?.preferences, change)
  return preferences === undefined ? {} : { preferences }
}

export function targetColumns(targets: TargetNumbers) {
  return {
    target_calories: Math.round(targets.calories),
    target_protein: Math.round(targets.protein),
    target_carbs: Math.round(targets.carbs),
    target_fat: Math.round(targets.fat),
  }
}

/**
 * Check a goal, and suggested targets accepted with it, against the rules. The
 * page works from the same function, so a difference means it was out of date or
 * the request was made up. Returns an error code, or `null`.
 */
export function refuseTargets(
  profile: TargetProfile,
  goal: Goal | null,
  targets?: TargetNumbers
): string | null {
  if (goal === 'lose' && deficitBlock(profile)) return ActionError.GOAL_UNAVAILABLE
  if (targets && !sameTargets(calculateDailyTargets(profile, goal), targets)) {
    return ActionError.TARGETS_OUTDATED
  }
  return null
}
