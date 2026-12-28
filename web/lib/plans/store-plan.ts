import 'server-only'

import { randomUUID } from 'crypto'
import { z } from 'zod'
import { supabase } from '@/lib/supabaseClient'
import type { Database, Json } from '@/lib/database.types'
import { ActionError } from '@/lib/errors'
import { defaultGoalColumns } from '@/lib/metrics/goals'
import { fitsPlanLimits } from '@/lib/plans/plan-limits'
import { isSameVersion, normalizePlanStructure, type NewPlanDay, type PlanVersion } from '@/lib/plans/types'
import { cutText } from '@/lib/utils/cut-text'
import { getTodayDate } from '@/lib/utils/date'
import { firstZodError, planMetaSchema } from '@/lib/validation/schemas'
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

/** The texts around a plan are one line each. Longer ones are cut, never refused. */
const TEXT_LIMITS = { description: 1000, label: 100 }
const cut = (text: string | null | undefined, max: number) => (text ? cutText(text, max) : null)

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
      .select('name, description, structure, updated_at')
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
        // An older one can be longer: it is cut only when it changes.
        description: to.description === stored.description ? stored.description : cut(to.description, TEXT_LIMITS.description),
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

/**
 * Verifies the given plan exists and is owned by `userId`.
 * Returns null on success, or a failure result to return to the caller.
 */
export async function assertPlanOwner(
  planId: string,
  userId: string
): Promise<{ success: false; error: string } | null> {
  const { data, error } = await supabase
    .from('workout_plans')
    .select('creator_id')
    .eq('id', planId)
    .single()

  if (error || !data) {
    return { success: false, error: ActionError.PLAN_NOT_FOUND }
  }
  if (data.creator_id !== userId) {
    return { success: false, error: ActionError.FORBIDDEN }
  }
  return null
}

/** Make one of the user's own plans the current one, starting today. */
export async function makePlanCurrent(
  userId: string,
  planId: string
): Promise<{ success: true } | { success: false; error: string }> {
  const ownerCheck = await assertPlanOwner(planId, userId)
  if (ownerCheck) return ownerCheck
  try {
    planLogger.info('Setting current plan', { userId, planId })

    const today = getTodayDate()

    const { data: settings, error: fetchError } = await supabase
      .from('user_settings')
      .select('user_id')
      .eq('user_id', userId)
      .single()

    if (fetchError && fetchError.code !== 'PGRST116') {
      planLogger.error('Failed to fetch user settings', { error: fetchError.message })
      throw new Error(fetchError.message)
    }

    if (settings) {
      const { error: updateError } = await supabase
        .from('user_settings')
        .update({ current_plan_id: planId, current_plan_start_date: today })
        .eq('user_id', userId)
      if (updateError) throw new Error(updateError.message)
    } else {
      const { error: insertError } = await supabase.from('user_settings').insert({
        user_id: userId,
        current_plan_id: planId,
        current_plan_start_date: today,
        ...defaultGoalColumns(),
      })
      if (insertError) throw new Error(insertError.message)
    }

    return { success: true }
  } catch (error) {
    planLogger.error('Error setting current plan', { error: String(error) })
    return { success: false, error: ActionError.DB_UPDATE_FAILED }
  }
}

/** A plan as a form or the AI made it. */
export interface NewPlan {
  name: string
  description?: string | null
  goal?: string | null
  experience_level?: string | null
  frequency_per_week: number
  duration_weeks?: number | null
  days: NewPlanDay[]
}

/**
 * Store a new plan; see {@link storePlan} for one whose id is stored already. `ai` is
 * set for a plan that the AI made.
 */
export async function createPlan(
  userId: string,
  plan: NewPlan,
  { id = randomUUID(), ai }: { id?: string; ai?: { prompt?: string | null; model: string } } = {}
): Promise<{ success: true; data: StoredPlan } | { success: false; error: string }> {
  const parsed = planMetaSchema.safeParse(plan)
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) }
  }

  if (!z.uuid().safeParse(id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED }
  }

  const structure = normalizePlanStructure({ days: plan.days })
  if (!Array.isArray(plan.days) || !fitsPlanLimits(structure.days)) {
    return { success: false, error: ActionError.VALIDATION_FAILED }
  }

  try {
    planLogger.info('Creating custom plan', { userId, planId: id })

    const trainingDays = structure.days.filter((d) => !d.rest_day).length

    const stored = await storePlan({
      id,
      name: plan.name,
      description: cut(plan.description, TEXT_LIMITS.description),
      goal: cut(plan.goal, TEXT_LIMITS.label) || 'general',
      experience_level: cut(plan.experience_level, TEXT_LIMITS.label) || 'beginner',
      frequency_per_week: trainingDays || plan.frequency_per_week,
      duration_weeks: plan.duration_weeks || null,
      creator_id: userId,
      plan_type: 'custom',
      is_ai_generated: ai !== undefined,
      ai_prompt: ai?.prompt ?? null,
      ai_model_version: ai?.model ?? null,
      structure: structure as unknown as Json,
    })
    return stored
      ? { success: true, data: stored }
      : { success: false, error: ActionError.DB_INSERT_FAILED }
  } catch (error) {
    planLogger.error('Error creating custom plan', { error: String(error) })
    return { success: false, error: ActionError.DB_INSERT_FAILED }
  }
}
