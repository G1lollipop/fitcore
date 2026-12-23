import { supabase } from '@/lib/supabaseClient'

import { CONTEXT_WAIT_MS } from '@/lib/ai/coach-limits'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { CoachDay, UserContextPart, UserContextPayload } from '@/lib/ai/types'
import type { Database } from '@/lib/database.types'
import {
  goalFromPreferences,
  hasCustomTargets,
  unitsFromPreferences,
} from '@/lib/metrics/daily-targets'
import { sumMacros } from '@/lib/metrics/macros'
import { normalizePlanStructure } from '@/lib/plans/types'
import { addDays, formatClock, toLocalDateStr } from '@/lib/utils/date'

type SettingsRow = Database['public']['Tables']['user_settings']['Row'] & {
  workout_plans: { name: string; creator_id: string | null; structure: unknown } | null
}
type Dated<T> = T & { date: string }

/** How many days before today the coach is told about. */
const EARLIER_DAYS = 6

function dayOf(
  date: string,
  foods: Dated<DietLogItem>[],
  workouts: Dated<WorkoutLogItem>[]
): CoachDay {
  const eaten = foods.filter((log) => log.date === date)
  const trained = workouts.filter((log) => log.date === date)
  return {
    date,
    foods: eaten.length,
    ...sumMacros(eaten),
    burned: trained.reduce((sum, log) => sum + (log.calories_burned ?? 0), 0),
    minutes: trained.reduce((sum, log) => sum + (log.duration_minutes ?? 0), 0),
    workouts: trained.map((log) => log.workout_name),
  }
}

/**
 * The coach's view of the user, in three reads at once. Totals are added up from
 * the entries, never taken from the `daily_stats` cache.
 */
export async function buildUserContext(userId: string): Promise<UserContextPayload> {
  const now = new Date()
  const today = toLocalDateStr(now)
  const since = addDays(today, -EARLIER_DAYS)
  // A read that hangs becomes a failed one, so the turn can go on without it.
  const limit = AbortSignal.timeout(CONTEXT_WAIT_MS)

  const [settingsResult, foodResult, workoutResult] = await Promise.all([
    supabase
      .from('user_settings')
      .select('*, workout_plans!current_plan_id(name, creator_id, structure)')
      .eq('user_id', userId)
      .abortSignal(limit)
      .maybeSingle(),
    supabase
      .from('food_logs')
      .select('id, date, food_name, calories, protein, carbs, fat, logged_at')
      .eq('user_id', userId)
      .gte('date', since)
      .lte('date', today)
      .order('logged_at', { ascending: true })
      .abortSignal(limit),
    supabase
      .from('workout_logs')
      .select('id, date, workout_name, sets, duration_minutes, calories_burned, logged_at')
      .eq('user_id', userId)
      .gte('date', since)
      .lte('date', today)
      .order('logged_at', { ascending: true })
      .abortSignal(limit),
  ])

  // A failed read must reach the coach as "could not read", not as "no meals".
  const failed: UserContextPart[] = []
  const reads: Array<[UserContextPart[], { error: unknown }]> = [
    [['settings', 'plan'], settingsResult],
    [['meals'], foodResult],
    [['workouts'], workoutResult],
  ]
  for (const [parts, { error }] of reads) {
    if (!error) continue
    failed.push(...parts)
    console.error(`[buildUserContext] ${parts.join(' and ')} read failed:`, error)
  }

  const settings = settingsResult.data as unknown as SettingsRow | null
  const foods = (foodResult.data as Dated<DietLogItem>[] | null) ?? []
  const workouts = (workoutResult.data as Dated<WorkoutLogItem>[] | null) ?? []

  // This client is not held back by row level security, and the settings row only
  // points at the plan, so whose plan it is has to be checked here.
  let plan = settings?.workout_plans ?? null
  if (plan && plan.creator_id !== userId) {
    console.error('[buildUserContext] the active plan belongs to someone else')
    plan = null
    failed.push('plan')
  }

  return {
    failed,
    now: { date: today, time: formatClock(now) },
    units: unitsFromPreferences(settings?.preferences),
    goal: goalFromPreferences(settings?.preferences),
    profile: {
      age: settings?.age ?? null,
      gender: settings?.gender ?? null,
      height: settings?.height ?? null,
      weight: settings?.weight ?? null,
      activityLevel: settings?.activity_level ?? null,
    },
    targets: {
      calories: settings?.target_calories ?? null,
      protein: settings?.target_protein ?? null,
      carbs: settings?.target_carbs ?? null,
      fat: settings?.target_fat ?? null,
      custom: hasCustomTargets(settings?.preferences),
    },
    plan: plan && {
      name: plan.name,
      // Without its days a plan would read as a week of rest.
      structure: Array.isArray((plan.structure as { days?: unknown } | null)?.days)
        ? normalizePlanStructure(plan.structure)
        : null,
    },
    today: dayOf(today, foods, workouts),
    earlierDays: Array.from({ length: EARLIER_DAYS }, (_, i) =>
      dayOf(addDays(today, -1 - i), foods, workouts)
    ),
    logs: {
      dietLogs: foods.filter((log) => log.date === today),
      workoutLogs: workouts.filter((log) => log.date === today),
    },
  }
}
