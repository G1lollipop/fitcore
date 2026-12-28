'use server';

import { authedUserId } from '@/lib/auth/require-user';
import {
  makePlan,
  previewPlan,
  type GeneratePlanInput,
  type GenerateResult,
  type PreviewPlanInput,
  type PreviewResult,
} from '@/lib/plans/generate';

/** Make a plan from a goal in the user's words, store it and make it current. */
export async function generateWorkoutPlan(input: GeneratePlanInput): Promise<GenerateResult> {
  const a = await authedUserId();
  return a.ok ? makePlan(a, input) : a.result;
}

/** What the AI would make of a goal, or of a change to the current plan. Stores nothing. */
export async function previewWorkoutPlan(input: PreviewPlanInput): Promise<PreviewResult> {
  const a = await authedUserId();
  return a.ok ? previewPlan(a, input) : a.result;
}
