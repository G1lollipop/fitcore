'use server';

import { randomUUID } from 'crypto';
import { z } from 'zod';
import { createChatCompletion } from '@/lib/ai/chat-completion';
import { AI_CHAT_MODEL, AI_CHAT_MODELS } from '@/lib/ai/model';
import { crisisFirst, emergencyFirst } from '@/lib/ai/coach-safety-guard';
import { PLAN_SAFETY_RULES } from '@/lib/ai/safety-prompt';
import { authedUserId } from '@/lib/auth/require-user';
import { chargeGuestAiCredit, refundGuestAiCredit } from '@/lib/auth/guest-ai-credit';
import { ActionError } from '@/lib/errors';
import { supabase } from '@/lib/supabaseClient';
import { TARGET_RULES, unitsFromPreferences } from '@/lib/metrics/daily-targets';
import { gymUnitOf, type GymUnit } from '@/lib/units';
import { TRAINING_LIMITS } from '@/lib/training/limits';
import { getTodayDate } from '@/lib/utils/date';
import { createCustomPlan, setCurrentPlan } from '@/app/actions/plans';
import {
  ADJUST_RULES,
  adjustmentMessage,
  newExercise,
  PLAN_REQUEST_MAX_LENGTH,
  reconcileWeek,
  todayLine,
  type AdjustContext,
} from '@/lib/plans/adjust-plan';
import { cutName } from '@/lib/plans/plan-limits';
import { planName } from '@/lib/plans/plan-name';
import { isForShortTime, onlyAsksForEasier, withFewerSets } from '@/lib/plans/request-hints';
import { adviceFor, createWeigher, holdsAdvice, type Weigher } from '@/lib/plans/said-weights';
import { readCurrentPlanId, readOwnPlan, type StoredPlan } from '@/lib/plans/store-plan';
import {
  normalizePlanStructure,
  plannedWeights,
  type NoPlan,
  type NotDone,
  type PlanDay,
  type PlanExercise,
  type PlanNotes,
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
  "kind": "plan" | "question" | "log",
  "name": string,                  // plan name, 2 to 6 words, e.g. "Upper/Lower Hypertrophy Split"; never a rule or a sentence
  "description": string,           // one-line description
  "goal": "general" | "strength" | "muscle_gain" | "fat_loss" | "endurance",
  "experience_level": "beginner" | "intermediate" | "advanced",
  "duration_weeks": number,        // 4-12
  "days": [                        // EXACTLY 7 elements, Monday → Sunday
    {
      "name": string,              // training-day name (e.g. "Chest & Triceps"); use "Rest" for rest days
      "rest_day": boolean,
      "exercises": [               // [] on rest days; 4-6 on training days
        { "name": string, "sets": number, "reps_min": number, "reps_max": number, "weight_change"?: object }
      ]
    }
  ],
  "not_done": [ { "what": string, "why": string } ]   // [] when everything asked for is done
}

"kind" says what the user's message is:
- "plan": a wish for the training or its plan, however short or vague ("too tiring", "my knee hurts"), also when worded as a question ("can I do it tomorrow instead?").
- "question": it asks for information, such as about food or training, and wants nothing planned or changed.
- "log": it only tells what the user has already done or eaten ("did 3 sets of bench at 70 today").
For "question" and "log" return "days": [] and leave the rest out.

"weight_change": only where the user's message itself names an amount of weight for that exercise; otherwise leave it out. Never suggest a weight yourself.
- {"op": "set" | "add" | "percent", "value": number, "unit": "kg" | "lb" | null}
- "value" is the number exactly as the user wrote it, negative to go down. Never convert, add up or round it: the app does. "add 2.5 kg" is op "add" with value 2.5; "10% less" is op "percent" with value -10; "to 60%" is op "percent" with value 60, because the app reads from the message whether it means to or by.
- "unit": only if the user wrote one, otherwise null.
- A body weight, an age, a number of reps, a record, a goal to reach one day or the heaviest dumbbell at hand is not an amount to train with.

"not_done": every part of the message that you did not follow or could not do, with the reason, each in under 15 words and in the language of the message. A week has 7 days, for example, and keeps a rest day; many sets do not fit into 15 minutes; nobody gains 10 kg of muscle in a month. Never leave something out without saying so here, and name nothing here that you did.

Rules:
1) Use concrete, widely-recognized exercise names (e.g. "Barbell Bench Press", "Romanian Deadlift", "Lat Pulldown").
2) Choose a sensible training frequency and rest days for the goal (typically 3-5 training days/week).
3) sets 3-5; hypertrophy reps 8-12, strength 4-6, endurance 12-20.
4) Don't repeat the same exercise within a day.
5) When the user names how long a workout may take, it comes before the numbers above: plan only as many exercises and sets as fit, with rests.
6) Output JSON only — no extra text.

${PLAN_SAFETY_RULES}`;

type Failure = { success: false; error: string };
type PreviewResult =
  | { success: true; data: PlanPreviewPayload; notes: PlanNotes; noPlan?: undefined }
  | { success: true; noPlan: NoPlan; data?: undefined }
  | Failure;

const failure = (error: string): Failure => ({ success: false, error });

type Reply = GeneratedPlan | { noPlan: NoPlan };

const asksForNoPlan = (reply: Reply): reply is { noPlan: NoPlan } => !('days' in reply);

/** A message that asks for no plan gets none, whatever else the reply holds. */
function parsePlan(content: string | null | undefined): Reply | null {
  try {
    const parsed = JSON.parse(content ?? '') as Record<string, unknown> | null;
    if (parsed?.kind === 'question' || parsed?.kind === 'log') {
      // The safety rules put their advice in the name, whatever the message is.
      const advice = [parsed.name, parsed.description].map(asText).find(holdsAdvice)?.slice(0, 200);
      return { noPlan: { kind: parsed.kind, ...(advice && { advice }) } };
    }
    if (parsed?.kind === 'undo') return { noPlan: { kind: 'undo', all: parsed.all === true } };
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
): Promise<{ success: true; reply: Reply } | Failure> {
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

/** The most reasons shown, and the most characters of each half. */
const NOT_DONE = { count: 4, length: 160 };

function notDone(reply: GeneratedPlan): NotDone[] {
  if (!Array.isArray(reply.not_done)) return [];
  return reply.not_done
    .map((value: unknown) => {
      const { what, why } = (value ?? {}) as { what?: unknown; why?: unknown };
      return { what: asText(what).slice(0, NOT_DONE.length), why: asText(why).slice(0, NOT_DONE.length) };
    })
    .filter(({ what, why }) => what || why)
    .slice(0, NOT_DONE.count);
}

/**
 * The unit the user trains in, for an amount without one, and whether the profile
 * says that they are under 18; `null` when it could not be read.
 */
async function readLifter(userId: string): Promise<{ gym: GymUnit; minor: boolean } | null> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('preferences, age')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    console.error('[readLifter] Query error:', error.message);
    return null;
  }
  const age = data?.age ?? 0;
  return {
    gym: gymUnitOf(unitsFromPreferences(data?.preferences)),
    minor: age > 0 && age < TARGET_RULES.adultAge,
  };
}

/** Every exercise that is named in these weeks, which the AI may have written. */
function exerciseNames(...weeks: (unknown[] | null)[]): string[] {
  return weeks.flatMap((days) =>
    (days ?? []).flatMap((day) => {
      const listed = (day as { exercises?: unknown } | null)?.exercises;
      return Array.isArray(listed) ? listed.map((ex: { name?: unknown } | null) => asText(ex?.name)).filter(Boolean) : [];
    })
  );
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
  advice: string | null,
  current?: AdjustContext
): PlanPreviewPayload {
  const weeks = reply.duration_weeks;
  const frequency = days.filter((d) => !d.rest_day).length;
  // The longest name that can be stored.
  const name = planName(asText(reply.name), current?.name || `${frequency}-day workout plan`, advice).slice(0, 100);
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
    frequency_per_week: frequency,
    days,
    aiPrompt,
    isAiGenerated: true,
  };
}

/**
 * The 7-day week of a brand-new plan. No exercise catalog: the app is AI-first
 * and stores exercises as free text.
 */
function newWeek(reply: GeneratedPlan, weigher: Weigher): PlanDay[] | null {
  const days = reply.days.slice(0, 7).map((value, i): PlanDay => {
    const day = (value ?? {}) as { name?: unknown; rest_day?: unknown; exercises?: unknown };
    const listed = Array.isArray(day.exercises) ? day.exercises : [];
    const exercises =
      day.rest_day === true
        ? []
        : listed
            .map((ex) => newExercise(ex, weigher))
            .filter((ex): ex is PlanExercise => ex !== null)
            .slice(0, TRAINING_LIMITS.exercises);
    const rest = exercises.length === 0;
    return {
      name: cutName(asText(day.name)) || (rest ? 'Rest' : `Training day ${i + 1}`),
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
): Promise<GenerateResult> {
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
  if (earlier) return activateStored(earlier);

  const preview = await previewWorkoutPlan({ goalText });
  if (!preview.success || preview.noPlan) return preview;
  // The try whose answer was lost may have finished while the AI was working.
  const [meanwhile, currentNow] = await Promise.all([
    storedForGoal(),
    readCurrentPlanId(a.userId),
  ]);
  if (meanwhile) return activateStored(meanwhile);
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
  const confirmed = await confirmWorkoutPlan({ ...preview.data, id });
  return confirmed.success ? { ...confirmed, notes: preview.notes } : confirmed;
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
  /** The user's earlier requests in this review, oldest first. */
  earlier?: string[];
  /** The days from before this review, when `current` is an adjustment of them. */
  before?: PlanDay[];
}

/** As many earlier requests as the model gets: "make that 95" is about one of the last. */
const MAX_EARLIER = 5;

async function previewAdjustment(
  user: { userId: string; isGuest: boolean },
  instruction: string,
  { current, earlier: allEarlier, before: daysBefore }: PreviewPlanInput
): Promise<PreviewResult> {
  if (!current?.planId || !Array.isArray(current.days)) return failure(ActionError.MISSING_PARAMS);

  const [stored, lifter] = await Promise.all([
    readOwnPlan(user.userId, current.planId),
    readLifter(user.userId),
  ]);
  // Without the plan there is nothing to adjust: never make up a new one instead.
  if (!stored.ok) return failure(ActionError.PLAN_READ_FAILED);
  if (!stored.plan) return failure(ActionError.PLAN_NOT_FOUND);
  // "Bench 155" is either 155 kg or 155 lb: never guessed.
  if (!lifter) return failure(ActionError.SETTINGS_READ_FAILED);

  const plan: AdjustContext = {
    name: current.name || stored.plan.name,
    description: current.description ?? stored.plan.description,
    goal: current.goal ?? stored.plan.goal,
    experience_level: current.experience_level ?? stored.plan.experience_level,
    duration_weeks: current.duration_weeks ?? stored.plan.duration_weeks,
    aiPrompt: stored.plan.ai_prompt,
    days: normalizePlanStructure({ days: current.days }).days,
  };
  const earlier = (Array.isArray(allEarlier) ? allEarlier : [])
    .filter((text) => typeof text === 'string')
    .slice(-MAX_EARLIER)
    .map((text) => text.slice(0, PLAN_REQUEST_MAX_LENGTH));
  const before = Array.isArray(daysBefore) ? normalizePlanStructure({ days: daysBefore }).days : null;
  const message = adjustmentMessage(plan, instruction, { today: getTodayDate(), earlier, before });
  if (!message) return failure(ActionError.PLAN_WEEK_TOO_LONG);

  const answer = await askForPlan(user, `${SYSTEM_PROMPT}\n\n${ADJUST_RULES}`, message);
  if (!answer.success) return answer;
  const { reply } = answer;
  if (asksForNoPlan(reply)) return { success: true, noPlan: reply.noPlan };
  const weigher = createWeigher({
    text: instruction,
    earlier,
    goal: plan.aiPrompt,
    // The stored plan too, so that the advice in it holds whatever the page sends.
    about: [plan.name, plan.description, stored.plan.name, stored.plan.description, asText(reply.name), asText(reply.description)],
    exercises: exerciseNames(plan.days, before, reply.days),
    ...lifter,
  });
  let days = reconcileWeek(plan.days, reply.days, { weigher, before });
  let left = notDone(reply);
  const same = (week: PlanDay[] | null) => JSON.stringify(week) === JSON.stringify(plan.days);
  // "Too tiring" gets less to do, not a question back.
  if (same(days) && onlyAsksForEasier(instruction)) {
    days = withFewerSets(plan.days);
    if (!same(days)) left = [];
  }
  weigher.finish(left.flatMap(({ what, why }) => [what, why]));
  return days
    ? {
        success: true,
        data: toPreview(reply, days, plan.aiPrompt ?? null, adviceFor(instruction, ...earlier), plan),
        notes: { notDone: left, weights: weigher.notes, ...(weigher.rounded.length && { rounded: weigher.rounded }), ...(isForShortTime(instruction) && !same(days) && { stays: true }) },
      }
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

  // Said by the app itself, at once: this does not wait for a model, nor depend on it.
  const advice = [emergencyFirst(request)?.replaceAll('**', ''), crisisFirst(request)].filter(Boolean).join(' ');
  if (advice) return { success: true, noPlan: { kind: 'emergency', advice } };

  if (instruction) return previewAdjustment(a, instruction, input);

  const lifter = await readLifter(a.userId);
  if (!lifter) return failure(ActionError.SETTINGS_READ_FAILED);
  const answer = await askForPlan(a, SYSTEM_PROMPT, `${todayLine(getTodayDate())}\nUser goal: ${request}`);
  if (!answer.success) return answer;
  const { reply } = answer;
  // There is no plan yet that could be taken back.
  if (asksForNoPlan(reply)) {
    return { success: true, noPlan: reply.noPlan.kind === 'undo' ? { kind: 'question' } : reply.noPlan };
  }
  const weigher = createWeigher({
    text: request,
    about: [asText(reply.name), asText(reply.description)],
    exercises: exerciseNames(reply.days),
    // It is stored without a preview, so only the clearest amounts count.
    changes: false,
    ...lifter,
  });
  const days = newWeek(reply, weigher);
  const left = notDone(reply);
  weigher.finish(left.flatMap(({ what, why }) => [what, why]));
  return days
    ? {
        success: true,
        data: toPreview(reply, days, request, adviceFor(request)),
        notes: { notDone: left, weights: weigher.notes, taken: plannedWeights(days) },
      }
    : failure(ActionError.AI_PARSE_EMPTY);
}

type ConfirmResult =
  | { success: true; data: { id: string; name: string; frequency_per_week: number } }
  | Failure;

type GenerateResult =
  | { success: true; data: { id: string; name: string; frequency_per_week: number }; notes?: PlanNotes; noPlan?: undefined }
  | { success: true; noPlan: NoPlan; data?: undefined }
  | Failure;

/** A plan whose first answer was lost: what it left out is gone, but not its weights. */
async function activateStored(plan: StoredPlan): Promise<GenerateResult> {
  const res = await activate(plan);
  const { days } = normalizePlanStructure(plan.structure);
  return res.success ? { ...res, notes: { notDone: [], weights: [], taken: plannedWeights(days) } } : res;
}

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
