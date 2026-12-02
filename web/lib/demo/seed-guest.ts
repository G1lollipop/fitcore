import 'server-only'

import { supabase } from '@/lib/supabaseClient'
import type { Json } from '@/lib/database.types'
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats'
import { getTodayDate, minutesOfDay } from '@/lib/utils/date'
import { buildGuestDemoData } from '@/lib/demo/guest-demo-data'

/**
 * Writes the sample data (lib/demo/guest-demo-data.ts) for a new guest
 * account. Only ever called for an anonymous (guest) user id.
 *
 * Safe to call again after a partial failure: the guest's earlier sample rows
 * are removed first, and the profile row (which marks onboarding as done) is
 * written last, so a guest is either fully seeded or sent through seeding
 * again on the next "Try the demo" tap.
 */
export async function seedGuestDemo(userId: string): Promise<void> {
  const today = getTodayDate()
  const data = buildGuestDemoData(today, minutesOfDay(new Date()))

  // Clear any half-written earlier attempt (workout sets cascade).
  await check(supabase.from('user_settings').delete().eq('user_id', userId))
  await check(supabase.from('food_logs').delete().eq('user_id', userId))
  await check(supabase.from('workout_logs').delete().eq('user_id', userId))
  await check(supabase.from('workout_plans').delete().eq('creator_id', userId))

  const { data: plan, error: planError } = await supabase
    .from('workout_plans')
    .insert({
      name: data.plan.name,
      description: data.plan.description,
      goal: data.plan.goal,
      experience_level: data.plan.experience_level,
      frequency_per_week: data.plan.frequency_per_week,
      duration_weeks: data.plan.duration_weeks,
      creator_id: userId,
      plan_type: 'custom',
      completed_sessions: data.workouts.length,
      is_ai_generated: false,
      structure: data.plan.structure as unknown as Json,
    })
    .select('id')
    .single()
  if (planError || !plan) throw new Error(`plan insert failed: ${planError?.message}`)

  await check(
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
      }))
    )
  )

  const { data: workoutRows, error: workoutError } = await supabase
    .from('workout_logs')
    .insert(
      data.workouts.map((w) => ({
        user_id: userId,
        date: w.date,
        logged_at: w.loggedAt,
        workout_name: w.workout_name,
        duration_minutes: w.duration_minutes,
        calories_burned: w.calories_burned,
        sets: w.sets.length,
        plan_id: plan.id,
      }))
    )
    .select('id, date')
  if (workoutError || !workoutRows) {
    throw new Error(`workout insert failed: ${workoutError?.message}`)
  }

  const idByDate = new Map(workoutRows.map((r) => [r.date, r.id]))
  const sets = data.workouts.flatMap((w) => {
    const workoutLogId = idByDate.get(w.date)
    return workoutLogId
      ? w.sets.map((s) => ({ ...s, workout_log_id: workoutLogId, logged_at: w.loggedAt }))
      : []
  })
  if (sets.length > 0) await check(supabase.from('workout_set_logs').insert(sets))

  for (const date of data.dates) {
    await recomputeDailyStats(userId, date)
  }

  await check(
    supabase.from('user_settings').upsert(
      {
        user_id: userId,
        ...data.settings,
        current_plan_id: plan.id,
        current_plan_start_date: data.plan.startDate,
      },
      { onConflict: 'user_id' }
    )
  )
}

async function check(query: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await query
  if (error) throw new Error(error.message)
}
