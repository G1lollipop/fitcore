import { storedMealSchema } from '@/lib/validation/stored-meal';
import { z } from 'zod';
import { ActionError } from '@/lib/errors';
import { GOALS, PROFILE_LIMITS, TYPED_CALORIES } from '@/lib/metrics/daily-targets';

/**
 * Input validation schemas for server actions that accept client-supplied
 * payloads (macros, onboarding profile, plan creation).
 *
 * These run on the server *after* authentication: even though the UI restricts
 * inputs, a server action is a public HTTP endpoint and must not trust the
 * client. Validation rejects out-of-range / malformed data before it reaches
 * the database.
 */

/**
 * Non-negative macro/quantity with a generous sanity ceiling. `z.number()`
 * already rejects NaN and ±Infinity (zod 4), so no separate finite check.
 */
const macro = z.number().min(0).max(100_000);

/** The same for a column that holds whole numbers: a decimal is rounded, not refused. */
const wholeMacro = macro.transform(Math.round);

export const dietLogInputSchema = z.object({
  // id / logged_at are server-managed in some paths; keep them lenient.
  id: z.string().max(200).optional(),
  food_name: z
    .string()
    .trim()
    .min(1, ActionError.FOOD_NAME_REQUIRED)
    .max(200, ActionError.FOOD_NAME_TOO_LONG),
  calories: wholeMacro,
  protein: wholeMacro,
  carbs: wholeMacro,
  fat: wholeMacro,
  logged_at: z.string().max(64).optional(),
  meal: storedMealSchema.nullish(),
});

/** Non-negative integer with a generous sanity ceiling (sets/minutes/kcal). */
const count = z.number().int().min(0).max(100_000);

export const workoutLogInputSchema = z.object({
  id: z.string().max(200).optional(),
  workout_name: z
    .string()
    .trim()
    .min(1, ActionError.WORKOUT_NAME_REQUIRED)
    .max(200, ActionError.WORKOUT_NAME_TOO_LONG),
  sets: count.nullable(),
  duration_minutes: count,
  calories_burned: count,
  logged_at: z.string().max(64).optional(),
});

/** The longest text one Quick Log accepts: far more than a day's meals in one sentence. */
export const QUICK_LOG_MAX_CHARS = 1000;

/** A number, or text that is only a number ("30"). Anything else fails. */
const aiNumber = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() ? Number(value) : value),
  z.number()
);

/**
 * A workout's numbers as an AI estimated them: complete and possible for one
 * logged workout, up to a day-long event. The burn also has to fit the time: a
 * world-class effort is around 25 kcal a minute. The extra 100 is for entries
 * logged by reps, whose time is often given as a minute or none.
 */
export const aiWorkoutSchema = z
  .object({
    sets: aiNumber.pipe(z.number().min(0).max(200)).nullish(),
    duration_minutes: aiNumber.pipe(z.number().min(0).max(24 * 60)),
    calories_burned: aiNumber.pipe(z.number().min(0).max(10_000)),
  })
  .refine((w) => w.calories_burned <= 100 + 30 * w.duration_minutes);

export const onboardingDataSchema = z.object({
  gender: z.enum(['male', 'female']),
  age: z
    .number()
    .int(ActionError.AGE_INVALID)
    .min(PROFILE_LIMITS.age.min, ActionError.AGE_INVALID)
    .max(PROFILE_LIMITS.age.max, ActionError.AGE_INVALID),
  height: z
    .number()
    .min(PROFILE_LIMITS.height.min, ActionError.HEIGHT_INVALID)
    .max(PROFILE_LIMITS.height.max, ActionError.HEIGHT_INVALID),
  weight: z
    .number()
    .min(PROFILE_LIMITS.weight.min, ActionError.WEIGHT_INVALID)
    .max(PROFILE_LIMITS.weight.max, ActionError.WEIGHT_INVALID),
  activityLevel: z.enum(['sedentary', 'light', 'moderate', 'heavy']),
  /** `null`: none chosen. Left out: the caller says nothing about it. */
  goal: z.enum(GOALS).nullable().optional(),
});

const targetsOf = (calories: z.ZodNumber, grams: z.ZodNumber) =>
  z.object({ calories, protein: grams, carbs: grams, fat: grams });

/** Suggested targets the user accepted; the server checks them against its own calculation. */
export const suggestedTargetsSchema = targetsOf(macro, macro);

/**
 * Targets typed by hand. Calories must be a real day's intake: a target of 0 used
 * to save, and the dashboard then fell back to its default without saying so.
 */
export const typedTargetsSchema = targetsOf(
  z
    .number()
    .min(TYPED_CALORIES.min, ActionError.CALORIE_TARGET_INVALID)
    .max(TYPED_CALORIES.max, ActionError.CALORIE_TARGET_INVALID),
  z.number().min(0, ActionError.MACRO_TARGET_INVALID).max(2_000, ActionError.MACRO_TARGET_INVALID)
);

export const planMetaSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, ActionError.PLAN_NAME_REQUIRED)
    .max(100, ActionError.PLAN_NAME_TOO_LONG),
  frequency_per_week: z
    .number()
    .int(ActionError.FREQUENCY_INVALID)
    .min(1, ActionError.FREQUENCY_INVALID)
    .max(7, ActionError.FREQUENCY_INVALID),
});

const ACTION_ERROR_CODES: ReadonlySet<string> = new Set(Object.values(ActionError));

/**
 * The action's `error` field for a failed parse: the first issue's ActionError
 * code when the schema set one (the client localizes it with `tError`),
 * otherwise VALIDATION_FAILED. zod's own wording ("Invalid input: expected
 * number…") is never returned, since `tError` would show it to the user as is.
 */
export function firstZodError(err: z.ZodError): string {
  const message = err.issues[0]?.message;
  return message !== undefined && ACTION_ERROR_CODES.has(message)
    ? message
    : ActionError.VALIDATION_FAILED;
}
