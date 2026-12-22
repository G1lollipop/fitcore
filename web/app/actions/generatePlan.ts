'use server';

import { randomUUID } from 'crypto';
import { z } from 'zod';
import { createChatCompletion } from '@/lib/ai/chat-completion';
import { AI_CHAT_MODEL, AI_CHAT_MODELS } from '@/lib/ai/model';
import { PLAN_SAFETY_RULES } from '@/lib/ai/safety-prompt';
import { authedUserId } from '@/lib/auth/require-user';
import { chargeGuestAiCredit, refundGuestAiCredit } from '@/lib/auth/guest-ai-credit';
import { ActionError } from '@/lib/errors';
import { createCustomPlan, setCurrentPlan } from '@/app/actions/plans';
import {
  ADJUST_RULES,
  adjustmentMessage,
  newExercise,
  PLAN_REQUEST_MAX_LENGTH,
  reconcileWeek,
  type AdjustContext,
} from '@/lib/plans/adjust-plan';
import { readCurrentPlanId, readOwnPlan } from '@/lib/plans/store-plan';
import {
  normalizePlanStructure,
  type PlanDay,
  type PlanExercise,
  type PlanPreviewPayload,
} from '@/lib/plans/types';

/** The model's reply. Only `days` is known to be a list; the rest is unchecked. */
type GeneratedPlan = Record<string, unknown> & { days: unknown[] };

export interface GeneratePlanInput {
  /** Free-text goal, e.g. "Build muscle, train 4 days/week, have dumbbells and a barbell". */
  goalText: string;
  /**
   * Made by the form, one per goal, and kept while it tries again: a plan that
   * was stored, but whose answer was lost or that is not active yet, is then
   * used as it is.
   */
  id?: string;
  /** Ids of this form's requests for other goals, which this one replaces. */
  replaces?: string[];
}

const SYSTEM_PROMPT = `You are FitCore's professional personal trainer. Based on the user's goal, design a structured weekly workout plan with concrete, well-known exercises.

Return JSON strictly:
{
  "name": string,                  // plan name (concise, e.g. "Upper/Lower Hypertrophy Split")
  "description": string,           // one-line description
  "goal": "general" | "strength" | "muscle_gain" | "fat_loss" | "endurance",
  "experience_level": "beginner" | "intermediate" | "advanced",
  "duration_weeks": number,        // 4-12
  "days": [                        // EXACTLY 7 elements, Monday → Sunday
    {
      "name": string,              // training-day name (e.g. "Chest & Triceps"); use "Rest" for rest days
      "rest_day": boolean,
      "exercises": [               // [] on rest days; 4-6 on training days
        { "name": string, "sets": number, "reps_min": number, "reps_max": number }
      ]
    }
  ]
}

Rules:
1) Use concrete, widely-recognized exercise names (e.g. "Barbell Bench Press", "Romanian Deadlift", "Lat Pulldown").
2) Choose a sensible training frequency and rest days for the goal (typically 3-5 training days/week).
3) sets 3-5; hypertrophy reps 8-12, strength 4-6, endurance 12-20.
4) Don't repeat the same exercise within a day.
5) Output JSON only — no extra text.

${PLAN_SAFETY_RULES}`;

type Failure = { success: false; error: string };
type PreviewResult = { success: true; data: PlanPreviewPayload } | Failure;

const failure = (error: string): Failure => ({ success: false, error });

function parsePlan(content: string | null | undefined): GeneratedPlan | null {
  try {
    const parsed = JSON.parse(content ?? '') as { days?: unknown } | null;
    return parsed && Array.isArray(parsed.days) && parsed.days.length > 0
      ? (parsed as GeneratedPlan)
      : null;
  } catch {
    return null;
  }
}

/**
 * A whole multi-day plan is by far the longest reply the app asks for, so each
 * model gets longer to produce it than the default before the next is tried.
 */
const PLAN_GENERATION_TIMEOUTS = { attemptTimeoutMs: 60_000, totalTimeoutMs: 120_000 };

/** Ask the model for a week; the caller checks what it says. Charges a guest's AI action. */
async function askForPlan(
  user: { userId: string; isGuest: boolean },
  system: string,
  message: string
): Promise<{ success: true; reply: GeneratedPlan } | Failure> {
  const refusal = await chargeGuestAiCredit(user.userId, user.isGuest);
  if (refusal) return failure(refusal);

  try {
    const response = await createChatCompletion(AI_CHAT_MODELS, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: message },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.4,
    }, PLAN_GENERATION_TIMEOUTS);
    const reply = parsePlan(response.choices[0]?.message?.content);
    return reply ? { success: true, reply } : failure(ActionError.AI_PARSE_EMPTY);
  } catch (error) {
    console.error('[askForPlan] LLM error:', error);
    // No model answered at all: give the guest's action back.
    await refundGuestAiCredit(user.userId, user.isGuest);
    return failure(ActionError.AI_PARSE_FAILED);
  }
}

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The plan around its days. An adjustment keeps the goal, level and length of
 * the `current` plan: the review does not show them. The description is not
 * shown either, so it only changes along with the name, which is. Safety advice
 * is put in both.
 */
function toPreview(
  reply: GeneratedPlan,
  days: PlanDay[],
  aiPrompt: string | null,
  current?: AdjustContext
): PlanPreviewPayload {
  const weeks = reply.duration_weeks;
  // The longest name that can be stored.
  const name = (asText(reply.name) || current?.name || 'AI workout plan').slice(0, 100);
  const description = asText(reply.description) || null;
  const about = current
    ? {
        description: name === current.name ? current.description : (description ?? current.description),
        goal: current.goal,
        experience_level: current.experience_level,
        duration_weeks: current.duration_weeks,
      }
    : {
        description,
        goal: asText(reply.goal) || 'general',
        experience_level: asText(reply.experience_level) || 'beginner',
        duration_weeks:
          typeof weeks === 'number' && Number.isFinite(weeks)
            ? Math.min(52, Math.max(1, Math.round(weeks)))
            : null,
      };
  return {
    id: randomUUID(),
    name,
    ...about,
    frequency_per_week: days.filter((d) => !d.rest_day).length,
    days,
    aiPrompt,
    isAiGenerated: true,
  };
}

/**
 * The 7-day week of a brand-new plan. No exercise catalog: the app is AI-first
 * and stores exercises as free text.
 */
function newWeek(reply: GeneratedPlan): PlanDay[] | null {
  const days = reply.days.slice(0, 7).map((value, i): PlanDay => {
    const day = (value ?? {}) as { name?: unknown; rest_day?: unknown; exercises?: unknown };
    const listed = Array.isArray(day.exercises) ? day.exercises : [];
    const exercises =
      day.rest_day === true
        ? []
        : listed.map(newExercise).filter((ex): ex is PlanExercise => ex !== null);
    const rest = exercises.length === 0;
    return {
      name: asText(day.name) || (rest ? 'Rest' : `Training day ${i + 1}`),
      rest_day: rest,
      exercises,
    };
  });

  // Pad to 7 days so the weekly (Mon–Sun) mapping downstream stays consistent.
  while (days.length < 7) {
    days.push({ name: 'Rest', rest_day: true, exercises: [] });
  }
  return days.some((day) => !day.rest_day) ? days : null;
}

/**
 * Generate a plan from a natural-language goal, store it and make it current.
 * Trying again with the same id and goal uses the plan that is already stored.
 */
export async function generateWorkoutPlan(
  input: GeneratePlanInput
): Promise<ConfirmResult> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const goalText = input.goalText?.trim();
  if (!goalText) return failure(ActionError.MISSING_PARAMS);
  if (goalText.length > PLAN_REQUEST_MAX_LENGTH) return failure(ActionError.PLAN_REQUEST_TOO_LONG);
  const id = input.id ?? randomUUID();
  if (!z.uuid().safeParse(id).success) return failure(ActionError.VALIDATION_FAILED);

  const storedForGoal = async () => {
    const stored = await readOwnPlan(a.userId, id);
    return stored.ok && stored.plan?.ai_prompt === goalText ? stored.plan : null;
  };

  const [earlier, currentBefore] = await Promise.all([
    storedForGoal(),
    readCurrentPlanId(a.userId),
  ]);
  if (earlier) return activate(earlier);

  const preview = await previewWorkoutPlan({ goalText });
  if (!preview.success) return preview;
  // The try whose answer was lost may have finished while the AI was working.
  const [meanwhile, currentNow] = await Promise.all([
    storedForGoal(),
    readCurrentPlanId(a.userId),
  ]);
  if (meanwhile) return activate(meanwhile);
  // Another plan became current while this one was made, such as that of a later
  // request with a changed goal: a slow answer must not take its place.
  if (
    currentNow &&
    currentBefore !== undefined &&
    currentNow !== currentBefore &&
    currentNow !== id &&
    !input.replaces?.includes(currentNow)
  ) {
    return failure(ActionError.PLAN_SUPERSEDED);
  }
  return confirmWorkoutPlan({ ...preview.data, id });
}

export interface PreviewPlanInput {
  /** Free-text goal for a brand-new plan, e.g. "Build muscle, train 4 days/week". */
  goalText?: string;
  /** What to change in the plan given by `current`. */
  instruction?: string;
  /**
   * The plan as it is on screen, which may be an adjustment that is not applied
   * yet. Whatever it leaves out is read from the stored plan.
   */
  current?: Partial<PlanPreviewPayload> & { planId: string; days: PlanDay[] };
}

async function previewAdjustment(
  user: { userId: string; isGuest: boolean },
  instruction: string,
  current: PreviewPlanInput['current']
): Promise<PreviewResult> {
  if (!current?.planId || !Array.isArray(current.days)) return failure(ActionError.MISSING_PARAMS);

  const stored = await readOwnPlan(user.userId, current.planId);
  // Without the plan there is nothing to adjust: never make up a new one instead.
  if (!stored.ok) return failure(ActionError.PLAN_READ_FAILED);
  if (!stored.plan) return failure(ActionError.PLAN_NOT_FOUND);

  const plan: AdjustContext = {
    name: current.name || stored.plan.name,
    description: current.description ?? stored.plan.description,
    goal: current.goal ?? stored.plan.goal,
    experience_level: current.experience_level ?? stored.plan.experience_level,
    duration_weeks: current.duration_weeks ?? stored.plan.duration_weeks,
    aiPrompt: stored.plan.ai_prompt,
    days: normalizePlanStructure({ days: current.days }).days,
  };
  const message = adjustmentMessage(plan, instruction);
  if (!message) return failure(ActionError.PLAN_WEEK_TOO_LONG);

  const answer = await askForPlan(user, `${SYSTEM_PROMPT}\n\n${ADJUST_RULES}`, message);
  if (!answer.success) return answer;
  const days = reconcileWeek(plan.days, answer.reply.days);
  return days
    ? { success: true, data: toPreview(answer.reply, days, plan.aiPrompt ?? null, plan) }
    : failure(ActionError.AI_PARSE_EMPTY);
}

/**
 * Build a plan preview from a free-text goal, or from the current plan and what
 * to change in it. Does not persist anything — the caller must confirm via
 * `confirmWorkoutPlan`.
 */
export async function previewWorkoutPlan(input: PreviewPlanInput): Promise<PreviewResult> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  const instruction = input.instruction?.trim();
  const goalText = input.goalText?.trim();
  const request = instruction || goalText;
  if (!request) return failure(ActionError.MISSING_PARAMS);
  if (request.length > PLAN_REQUEST_MAX_LENGTH) return failure(ActionError.PLAN_REQUEST_TOO_LONG);

  if (instruction) return previewAdjustment(a, instruction, input.current);

  const answer = await askForPlan(a, SYSTEM_PROMPT, `User goal: ${request}`);
  if (!answer.success) return answer;
  const days = newWeek(answer.reply);
  return days
    ? { success: true, data: toPreview(answer.reply, days, request) }
    : failure(ActionError.AI_PARSE_EMPTY);
}

type ConfirmResult =
  | { success: true; data: { id: string; name: string; frequency_per_week: number } }
  | Failure;

/** Make a stored plan the current one, so "today's workout" reflects it. */
async function activate(plan: {
  id: string;
  name: string;
  frequency_per_week: number;
}): Promise<ConfirmResult> {
  const activated = await setCurrentPlan(plan.id);
  if (!activated.success) return failure(ActionError.PLAN_NOT_ACTIVE);
  const { id, name, frequency_per_week } = plan;
  return { success: true, data: { id, name, frequency_per_week } };
}

/**
 * Persist a previously generated plan preview and make it current. Confirming
 * the same preview again, after a lost answer or a failed activation, stores no
 * second plan.
 */
export async function confirmWorkoutPlan(preview: PlanPreviewPayload): Promise<ConfirmResult> {
  const a = await authedUserId();
  if (!a.ok) return a.result;

  if (!preview?.name?.trim() || !Array.isArray(preview.days) || preview.days.length === 0) {
    return failure(ActionError.MISSING_PARAMS);
  }

  const created = await createCustomPlan(
    {
      name: preview.name,
      description: preview.description ?? undefined,
      goal: preview.goal ?? undefined,
      experience_level: preview.experience_level ?? undefined,
      frequency_per_week: preview.frequency_per_week,
      duration_weeks: preview.duration_weeks ?? undefined,
      days: preview.days,
    },
    {
      isAiGenerated: preview.isAiGenerated ?? true,
      aiPrompt: preview.aiPrompt ?? undefined,
      aiModelVersion: AI_CHAT_MODEL,
    },
    preview.id
  );
  return created.success ? activate(created.data) : created;
}
