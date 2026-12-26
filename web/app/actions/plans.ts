'use server';

import { randomUUID } from 'crypto';
import { z } from 'zod';
import { supabase } from '@/lib/supabaseClient';
import type { Json } from '@/lib/database.types';
import { createModuleLogger } from '@/lib/logger';
import { authedUserId } from '@/lib/auth/require-user';
import { planMetaSchema, firstZodError } from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import { getTodayDate } from '@/lib/utils/date';
import { defaultGoalColumns } from '@/lib/metrics/goals';
import {
  normalizePlanStructure,
  type PlanStructure,
  type PlanVersion,
} from '@/lib/plans/types';
import { fitsPlanLimits } from '@/lib/plans/plan-limits';
import { PLAN_COLUMNS, readOwnPlan, replaceInPlan, storePlan, type StoredPlan } from '@/lib/plans/store-plan';

const planLogger = createModuleLogger('PlanAPI');

/**
 * Verifies the given plan exists and is owned by `userId`.
 * Returns null on success, or a failure result to return to the caller.
 */
async function assertPlanOwner(
  planId: string,
  userId: string
): Promise<{ success: false; error: string } | null> {
  const { data, error } = await supabase
    .from('workout_plans')
    .select('creator_id')
    .eq('id', planId)
    .single();

  if (error || !data) {
    return { success: false, error: ActionError.PLAN_NOT_FOUND };
  }
  if (data.creator_id !== userId) {
    return { success: false, error: ActionError.FORBIDDEN };
  }
  return null;
}

/**
 * Overwrite a plan's whole day/exercise body (`workout_plans.structure`). The
 * incoming structure is normalized to a well-formed 7-day (Mon–Sun) shape and
 * `frequency_per_week` is recomputed from the training-day count so metadata
 * stays in sync with the edited body. Ownership is validated like other writes.
 */
export async function updatePlanStructure(planId: string, structure: PlanStructure) {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const ownerCheck = await assertPlanOwner(planId, a.userId);
  if (ownerCheck) return ownerCheck;
  try {
    planLogger.info('Updating plan structure', { planId });

    const normalized = normalizePlanStructure(structure);
    if (!fitsPlanLimits(normalized.days)) {
      const stored = await readOwnPlan(a.userId, planId);
      if (!stored.ok) return { success: false, error: ActionError.PLAN_READ_FAILED };
      if (!fitsPlanLimits(normalized.days, normalizePlanStructure(stored.plan?.structure).days)) {
        return { success: false, error: ActionError.VALIDATION_FAILED };
      }
    }
    const trainingDays = normalized.days.filter((d) => !d.rest_day).length;

    const { data, error } = await supabase
      .from('workout_plans')
      .update({
        structure: normalized as unknown as Json,
        frequency_per_week: trainingDays || 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', planId)
      .select(PLAN_COLUMNS)
      .single();

    if (error) {
      planLogger.error('Failed to update plan structure', { error: error.message, planId });
      throw new Error(error.message);
    }

    return { success: true, data };
  } catch (error) {
    planLogger.error('Error updating plan structure', { error: String(error), planId });
    return { success: false, error: ActionError.DB_UPDATE_FAILED };
  }
}

/**
 * Apply an adjustment, or take one back: `to` takes the place of `from` in the same
 * plan. Refused with `PLAN_CHANGED` when the plan is not `from` any more. Safe to repeat.
 */
export async function changePlan(
  planId: string,
  from: PlanVersion,
  to: PlanVersion
): Promise<{ success: true } | { success: false; error: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  if (!planId || !Array.isArray(from?.days) || !Array.isArray(to?.days) || !to.days.length) {
    return { success: false, error: ActionError.MISSING_PARAMS };
  }
  const named = planMetaSchema.pick({ name: true }).safeParse(to);
  if (!named.success) return { success: false, error: firstZodError(named.error) };
  // Nothing is written unless `from` is what is stored.
  if (!fitsPlanLimits(normalizePlanStructure(to).days, normalizePlanStructure(from).days)) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }

  const result = await replaceInPlan(a.userId, planId, from, to);
  if (result === 'done') return { success: true };
  const errors = {
    changed: ActionError.PLAN_CHANGED,
    gone: ActionError.PLAN_NOT_FOUND,
    failed: ActionError.DB_UPDATE_FAILED,
  };
  return { success: false, error: errors[result] };
}

export async function deletePlan(planId: string) {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const ownerCheck = await assertPlanOwner(planId, a.userId);
  if (ownerCheck) return ownerCheck;
  try {
    planLogger.info('Deleting plan', { planId });

    // The active plan is referenced from user_settings without ON DELETE, so
    // deleting it directly fails on the foreign key: unset it first, and put
    // it back if the delete then fails, so the user is never left with a plan
    // that still exists but is no longer selected.
    const { data: settings, error: readError } = await supabase
      .from('user_settings')
      .select('current_plan_id, current_plan_start_date')
      .eq('user_id', a.userId)
      .single();
    if (readError && readError.code !== 'PGRST116') {
      planLogger.error('Failed to read current plan', { error: readError.message, planId });
      throw new Error(readError.message);
    }
    const wasCurrent = settings?.current_plan_id === planId;

    if (wasCurrent) {
      const { error: unsetError } = await supabase
        .from('user_settings')
        .update({ current_plan_id: null, current_plan_start_date: null })
        .eq('user_id', a.userId)
        .eq('current_plan_id', planId);
      if (unsetError) {
        planLogger.error('Failed to unset current plan', { error: unsetError.message, planId });
        throw new Error(unsetError.message);
      }
    }

    const { error } = await supabase.from('workout_plans').delete().eq('id', planId);

    if (error) {
      planLogger.error('Failed to delete plan', { error: error.message, planId });
      if (wasCurrent) {
        // Only while nothing else has been selected in the meantime.
        const { error: restoreError } = await supabase
          .from('user_settings')
          .update({
            current_plan_id: planId,
            current_plan_start_date: settings?.current_plan_start_date ?? null,
          })
          .eq('user_id', a.userId)
          .is('current_plan_id', null);
        if (restoreError) {
          planLogger.error('Failed to restore current plan', { error: restoreError.message, planId });
        }
      }
      throw new Error(error.message);
    }

    return { success: true };
  } catch (error) {
    planLogger.error('Error deleting plan', { error: String(error), planId });
    return { success: false, error: ActionError.DB_DELETE_FAILED };
  }
}

export async function setCurrentPlan(planId: string) {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;
  const ownerCheck = await assertPlanOwner(planId, userId);
  if (ownerCheck) return ownerCheck;
  try {
    planLogger.info('Setting current plan', { userId, planId });

    const today = getTodayDate();

    const { data: settings, error: fetchError } = await supabase
      .from('user_settings')
      .select('user_id')
      .eq('user_id', userId)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      planLogger.error('Failed to fetch user settings', { error: fetchError.message });
      throw new Error(fetchError.message);
    }

    if (settings) {
      const { error: updateError } = await supabase
        .from('user_settings')
        .update({ current_plan_id: planId, current_plan_start_date: today })
        .eq('user_id', userId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const { error: insertError } = await supabase.from('user_settings').insert({
        user_id: userId,
        current_plan_id: planId,
        current_plan_start_date: today,
        ...defaultGoalColumns(),
      });
      if (insertError) throw new Error(insertError.message);
    }

    return { success: true };
  } catch (error) {
    planLogger.error('Error setting current plan', { error: String(error) });
    return { success: false, error: ActionError.DB_UPDATE_FAILED };
  }
}

export interface CustomPlanExercise {
  name: string;
  sets?: number | null;
  reps_min?: number | null;
  reps_max?: number | null;
  weight?: number | null;
}

export interface CustomPlanDay {
  name: string;
  rest_day?: boolean;
  exercises: CustomPlanExercise[];
}

/** Optional AI-provenance metadata for plans generated by the coach. */
export interface PlanAiMeta {
  isAiGenerated?: boolean;
  aiPrompt?: string;
  aiModelVersion?: string;
}

/**
 * Store a new plan. `id` is made by the form and stays the same when it tries
 * again, so a save whose answer was lost does not leave a second plan.
 */
export async function createCustomPlan(
  planData: {
    name: string;
    description?: string;
    goal?: string;
    experience_level?: string;
    frequency_per_week: number;
    duration_weeks?: number;
    days: CustomPlanDay[];
  },
  aiMeta?: PlanAiMeta,
  id: string = randomUUID()
): Promise<{ success: true; data: StoredPlan } | { success: false; error: string }> {
  const a = await authedUserId();
  if (!a.ok) return a.result;
  const userId = a.userId;

  const parsed = planMetaSchema.safeParse(planData);
  if (!parsed.success) {
    return { success: false, error: firstZodError(parsed.error) };
  }

  if (!z.uuid().safeParse(id).success) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }

  const structure = normalizePlanStructure({ days: planData.days });
  if (!Array.isArray(planData.days) || !fitsPlanLimits(structure.days)) {
    return { success: false, error: ActionError.VALIDATION_FAILED };
  }

  try {
    planLogger.info('Creating custom plan', { userId, planId: id });

    const trainingDays = structure.days.filter((d) => !d.rest_day).length;

    const stored = await storePlan({
      id,
      name: planData.name,
      description: planData.description || null,
      goal: planData.goal || 'general',
      experience_level: planData.experience_level || 'beginner',
      frequency_per_week: trainingDays || planData.frequency_per_week,
      duration_weeks: planData.duration_weeks || null,
      creator_id: userId,
      plan_type: 'custom',
      is_ai_generated: aiMeta?.isAiGenerated ?? false,
      ai_prompt: aiMeta?.aiPrompt ?? null,
      ai_model_version: aiMeta?.aiModelVersion ?? null,
      structure: structure as unknown as Json,
    });
    return stored
      ? { success: true, data: stored }
      : { success: false, error: ActionError.DB_INSERT_FAILED };
  } catch (error) {
    planLogger.error('Error creating custom plan', { error: String(error) });
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }
}
