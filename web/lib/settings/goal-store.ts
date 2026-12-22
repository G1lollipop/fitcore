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
async function readStoredSettings(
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
  if (targets) {
    const suggested = calculateDailyTargets(profile, goal)
    if (!suggested || !sameTargets(suggested, targets)) return ActionError.TARGETS_OUTDATED
  }
  return null
}

/** Postgres: a row with this key is already there. */
const UNIQUE_VIOLATION = '23505'

/**
 * Write what `build` makes of the stored row, but only while its preferences are
 * still the ones that were read: they are written back as a whole, so another
 * save in between would be lost. After such a save it is tried once more from a
 * fresh read. `create` also stores a first row.
 */
export async function writeSettings(
  userId: string,
  build: (row: StoredSettings | null) => { values: Settings['Update'] } | { error: string },
  { create = false }: { create?: boolean } = {}
): Promise<{ success: boolean; error?: string }> {
  const failed = { success: false, error: ActionError.SAVE_FAILED }
  for (let attempt = 0; attempt < 2; attempt++) {
    const stored = await readStoredSettings(userId)
    if (!stored.ok || (!stored.row && !create)) return failed
    const built = build(stored.row)
    if ('error' in built) return { success: false, error: built.error }

    if (!stored.row) {
      const { error } = await supabase
        .from('user_settings')
        .insert({ ...built.values, user_id: userId })
      if (!error) return { success: true }
      if (error.code === UNIQUE_VIOLATION) continue
      console.error('[writeSettings] Insert error:', error.message)
      return failed
    }

    const { preferences } = stored.row
    const write = supabase.from('user_settings').update(built.values).eq('user_id', userId)
    const { data, error } = await (
      preferences === null
        ? // An empty column and a stored JSON null both read as null.
          write.or('preferences.is.null,preferences.eq.null')
        : write.eq('preferences', JSON.stringify(preferences))
    ).select('user_id')
    if (error) {
      console.error('[writeSettings] Update error:', error.message)
      return failed
    }
    if (data.length > 0) return { success: true }
  }
  console.error('[writeSettings] The settings kept changing; nothing was saved')
  return failed
}
