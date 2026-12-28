'use server';

import { supabase } from '@/lib/supabaseClient';
import { createModuleLogger } from '@/lib/logger';
import { authedUserId } from '@/lib/auth/require-user';
import { planMetaSchema, firstZodError } from '@/lib/validation/schemas';
import { ActionError } from '@/lib/errors';
import { normalizePlanStructure, type PlanVersion } from '@/lib/plans/types';
import { fitsPlanLimits } from '@/lib/plans/plan-limits';
import {
  assertPlanOwner,
  createPlan,
  makePlanCurrent,
  replaceInPlan,
  type NewPlan,
} from '@/lib/plans/store-plan';

const planLogger = createModuleLogger('PlanAPI');

/**
 * Apply an adjustment, take one back, or store what was edited by hand: `to` takes the
 * place of `from` in the same plan. Refused with `PLAN_CHANGED` when the plan is not `from` any more. Safe to repeat.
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
  return a.ok ? makePlanCurrent(a.userId, planId) : a.result;
}

/**
 * Store a new plan. `id` is made by the form and stays the same when it tries
 * again, so a save whose answer was lost does not leave a second plan.
 */
export async function createCustomPlan(plan: NewPlan, id?: string) {
  const a = await authedUserId();
  return a.ok ? createPlan(a.userId, plan, { id }) : a.result;
}
