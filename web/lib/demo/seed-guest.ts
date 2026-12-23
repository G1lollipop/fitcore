import 'server-only'

import { supabase } from '@/lib/supabaseClient'
import type { Json } from '@/lib/database.types'
import { changePreferences } from '@/lib/metrics/daily-targets'
import { targetColumns } from '@/lib/settings/goal-store'
import { getTodayDate, minutesOfDay } from '@/lib/utils/date'
import { buildGuestDemoData, type GuestDemoData } from '@/lib/demo/guest-demo-data'

type Write = PromiseLike<{ error: { message: string } | null }>

/**
 * Writes the sample data (lib/demo/guest-demo-data.ts) for a guest account. Only
 * ever called for an anonymous (guest) user id.
 *
 * The visitor waits for this, so rows that do not need each other are written
 * together and the ids are chosen here instead of being read back.
 *
 * Safe to call again after a partial failure: the guest's earlier sample rows
 * are removed first, and the profile row (which marks onboarding as done) is
 * written last, so a guest is either fully seeded or sent through seeding
 * again on the next "Try the demo" tap. `isNew`: the account was made just now,
 * so there is nothing to remove.
 */
export async function seedGuestDemo(userId: string, isNew = false): Promise<void> {
  const data = buildGuestDemoData(getTodayDate(), minutesOfDay(new Date()))
  if (!isNew) await clearSample(userId)

  const planId = crypto.randomUUID()
  const workouts = data.workouts.map((workout) => ({ ...workout, id: crypto.randomUUID() }))

  await all(
    supabase.from('workout_plans').insert({
      id: planId,
      name: data.plan.name,
      description: data.plan.description,
      goal: data.plan.goal,
      experience_level: data.plan.experience_level,
      frequency_per_week: data.plan.frequency_per_week,
      duration_weeks: data.plan.duration_weeks,
      creator_id: userId,
      plan_type: 'custom',
      completed_sessions: workouts.length,
      is_ai_generated: false,
      structure: data.plan.structure as unknown as Json,
    }),
    supabase.from('food_logs').insert(
      data.foods.map((f) => ({
        user_id: userId,
        date: f.date,
        logged_at: f.loggedAt,
        food_name: f.food_name,
        calories: f.calories,
        protein: f.protein,
        carbs: f.carbs,
        fat: f.fat,
        meal: (f.meal ?? null) as unknown as Json,
      }))
    ),
    supabase.from('daily_stats').insert(dailyStats(userId, data))
  )
  // They link to the plan, and their sets to them.
  await all(
    supabase.from('workout_logs').insert(
      workouts.map((w) => ({
        id: w.id,
        user_id: userId,
        date: w.date,
        logged_at: w.loggedAt,
        workout_name: w.workout_name,
        duration_minutes: w.duration_minutes,
        calories_burned: w.calories_burned,
        sets: w.sets.length,
        plan_id: planId,
      }))
    )
  )
  await all(
    supabase.from('workout_set_logs').insert(
      workouts.flatMap((w) =>
        w.sets.map((set) => ({ ...set, workout_log_id: w.id, logged_at: w.loggedAt }))
      )
    )
  )

  const { gender, age, height, weight, activityLevel } = data.profile
  await all(
    supabase.from('user_settings').upsert(
      {
        user_id: userId,
        gender,
        age,
        height,
        weight,
        activity_level: activityLevel,
        ...targetColumns(data.targets),
        preferences: changePreferences(null, { goal: data.goal }),
        current_plan_id: planId,
        current_plan_start_date: data.plan.startDate,
      },
      { onConflict: 'user_id' }
    )
  )
}

/** Clears a half-written earlier attempt (workout sets cascade). */
async function clearSample(userId: string) {
  // The settings point to the plan, and so do the workouts.
  await all(supabase.from('user_settings').delete().eq('user_id', userId))
  await all(
    supabase.from('food_logs').delete().eq('user_id', userId),
    supabase.from('workout_logs').delete().eq('user_id', userId),
    supabase.from('daily_stats').delete().eq('user_id', userId)
  )
  await all(supabase.from('workout_plans').delete().eq('creator_id', userId))
}

/**
 * The `daily_stats` rows that `recompute_daily_stats` would make of the sample,
 * in one write instead of a request for each day. All its rows are known here,
 * and nobody else can be logging to the account yet.
 */
function dailyStats(userId: string, { foods, workouts }: GuestDemoData) {
  const dates = [...new Set([...foods, ...workouts].map((row) => row.date))]
  return dates.map((date) => {
    const eaten = foods.filter((food) => food.date === date)
    const trained = workouts.filter((workout) => workout.date === date)
    const sum = <T>(rows: T[], value: (row: T) => number) =>
      rows.reduce((total, row) => total + value(row), 0)
    return {
      user_id: userId,
      date,
      total_calories: sum(eaten, (food) => food.calories),
      total_protein: sum(eaten, (food) => food.protein),
      total_carbs: sum(eaten, (food) => food.carbs),
      total_fat: sum(eaten, (food) => food.fat),
      calories_burned: sum(trained, (workout) => workout.calories_burned),
      workout_duration: sum(trained, (workout) => workout.duration_minutes),
    }
  })
}

/**
 * Runs the writes together. Waits for every one before it fails, so that none is
 * still on its way when the next attempt clears up.
 */
async function all(...writes: Write[]) {
  const failed = (await Promise.all(writes)).find(({ error }) => error)
  if (failed) throw new Error(failed.error!.message)
}
