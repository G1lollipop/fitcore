import 'server-only'

import { supabase } from '@/lib/supabaseClient'
import type { Database, Json } from '@/lib/database.types'
import { isSameVersion, normalizePlanStructure, type PlanVersion } from '@/lib/plans/types'
import { createModuleLogger } from '@/lib/logger'

const planLogger = createModuleLogger('PlanStore')

// Plans carry their whole body in the `structure` JSON column: no day or
// exercise joins.
export const PLAN_COLUMNS = `
  id,
  name,
  description,
  goal,
  experience_level,
  frequency_per_week,
  duration_weeks,
  completed_sessions,
  is_ai_generated,
  ai_prompt,
  structure,
  created_at
`

type PlanTable = Database['public']['Tables']['workout_plans']
type PlanRow = PlanTable['Row']
type PlanInsert = PlanTable['Insert']

export type StoredPlan = Pick<
  PlanRow,
  | 'id'
  | 'name'
  | 'description'
  | 'goal'
  | 'experience_level'
  | 'frequency_per_week'
  | 'duration_weeks'
  | 'completed_sessions'
  | 'is_ai_generated'
  | 'ai_prompt'
  | 'structure'
  | 'created_at'
>

/** One of the user's own plans; `null` when they have none with this id. */
export async function readOwnPlan(
  userId: string,
  id: string
): Promise<{ ok: true; plan: StoredPlan | null } | { ok: false }> {
  const { data, error } = await supabase
    .from('workout_plans')
    .select(PLAN_COLUMNS)
    .eq('id', id)
    .eq('creator_id', userId)
    .maybeSingle()
  if (error) {
    planLogger.error('Failed to read plan', { error: error.message, planId: id })
    return { ok: false }
  }
  return { ok: true, plan: data }
}

/** The id of the current plan, `null` without one, `undefined` when it could not be read. */
export async function readCurrentPlanId(userId: string): Promise<string | null | undefined> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('current_plan_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    planLogger.warn('Failed to read current plan id', { error: error.message })
    return undefined
  }
  return data?.current_plan_id ?? null
}

/** Something else may be saved between the read and the write; then it is read once more. */
const REPLACE_TRIES = 3

/**
 * Put `to` in the place of `from` in one of the user's own plans, in the same row, so
 * that its workouts, start date and session count stay with it. Refused when the plan
 * is not `from` any more: it was changed since, here or on another device. Repeating
 * it after a lost answer finds the plan as `to` already, and that is a success.
 */
export async function replaceInPlan(
  userId: string,
  id: string,
  from: PlanVersion,
  to: PlanVersion
): Promise<'done' | 'changed' | 'gone' | 'failed'> {
  for (let i = 0; i < REPLACE_TRIES; i++) {
    const { data: stored, error } = await supabase
      .from('workout_plans')
      .select('name, structure, updated_at')
      .eq('id', id)
      .eq('creator_id', userId)
      .maybeSingle()
    if (error) {
      planLogger.error('Failed to read plan', { error: error.message, planId: id })
      return 'failed'
    }
    if (!stored) return 'gone'
    const now = { name: stored.name, days: normalizePlanStructure(stored.structure).days }
    if (isSameVersion(now, to)) return 'done'
    if (!isSameVersion(now, from)) return 'changed'

    const structure = normalizePlanStructure({ days: to.days })
    const { data: written, error: writeError } = await supabase
      .from('workout_plans')
      .update({
        name: to.name.trim(),
        description: to.description ?? null,
        structure: structure as unknown as Json,
        frequency_per_week: structure.days.filter((day) => !day.rest_day).length || 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('creator_id', userId)
      // Only the row that was just compared.
      .eq('updated_at', stored.updated_at)
      .select('id')
      .maybeSingle()
    if (writeError) {
      planLogger.error('Failed to change plan', { error: writeError.message, planId: id })
      return 'failed'
    }
    if (written) return 'done'
  }
  return 'changed'
}

/**
 * Store a plan under an id made before the first try. When that try did get
 * through and only its answer was lost, the row is already there: it takes the
 * content of this one instead of becoming a second plan.
 *
 * Returns `null` when nothing was stored, also when the id is someone else's.
 */
export async function storePlan(
  plan: PlanInsert & { id: string; creator_id: string }
): Promise<StoredPlan | null> {
  const { data, error } = await supabase
    .from('workout_plans')
    .insert({ ...plan, completed_sessions: 0 })
    .select(PLAN_COLUMNS)
    .single()
  if (!error) return data
  if (error.code !== '23505') {
    planLogger.error('Failed to store plan', { error: error.message, planId: plan.id })
    return null
  }

  const { data: updated, error: updateError } = await supabase
    .from('workout_plans')
    .update({ ...plan, updated_at: new Date().toISOString() })
    .eq('id', plan.id)
    .eq('creator_id', plan.creator_id)
    .select(PLAN_COLUMNS)
    .maybeSingle()
  if (updateError) {
    planLogger.error('Failed to update stored plan', { error: updateError.message, planId: plan.id })
  }
  return updated ?? null
}
