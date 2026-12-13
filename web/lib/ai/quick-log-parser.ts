/**
 * Quick Log parsing: turn one natural-language sentence into the food and
 * workout items that `quickLog` saves.
 *
 * Split out of `app/actions/quickLog.ts` (a `'use server'` module, where every
 * exported function becomes a public endpoint) so the offline evaluation in
 * `lib/ai/eval/eval-quick-log.ts` can run exactly the production parser — same
 * prompt, same model order, same normalization — without the save step.
 *
 * Flow: Gemini splits the input into segments and estimates each food's
 * nutrition in the same reply (or returns an empty list when the input logs
 * nothing: a question, reminder, plan, skipped meal) → the configured Modal
 * nutrition model estimates each food segment within a time budget; a call
 * that misses the budget or fails transiently keeps Gemini's (validated)
 * estimate → `toQuickLogItems` normalizes the segments into the rows and
 * results the action commits.
 */

import { randomUUID } from 'crypto'
import { createChatCompletion, type ChatClient } from '@/lib/ai/chat-completion'
import { AI_FAST_MODELS, failoverReason } from '@/lib/ai/model'
import {
  fetchNutritionApi,
  UnknownNutritionEstimateError,
  type NutritionApiResponse,
} from '@/lib/ai/nutrition-client'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { z } from 'zod'

/** Where a saved food's calories and macros came from. */
export type NutritionSource = 'qwen' | 'gemma-v2' | 'gemini'

export type QuickLogFoodResult = {
  kind: 'food'
  id: string
  name: string
  calories: number
  protein: number
  carbs: number
  fat: number
  /** Absent on results saved before the Gemini fallback existed (all Qwen). */
  nutritionSource?: NutritionSource
}

export type QuickLogWorkoutResult = {
  kind: 'workout'
  id: string
  name: string
  sets: number | null
  durationMinutes: number
  caloriesBurned: number
}

export type QuickLogResult = QuickLogFoodResult | QuickLogWorkoutResult

export interface ParsedSegment {
  kind: 'food' | 'workout'
  food_name?: string
  calories?: number
  protein?: number
  carbs?: number
  fat?: number
  workout_name?: string
  sets?: number | null
  duration_minutes?: number
  calories_burned?: number
  /** Set by `addNutrition` on food segments. */
  nutrition_source?: NutritionSource
}

export const QUICK_LOG_SYSTEM_PROMPT = `You are FitCore's quick-log parser. The user types one message into a logging bar. Extract the food they ate and the workouts they did as structured items, and nothing else.

Return JSON: { "items": ParsedSegment[] }

Each ParsedSegment shape:
- kind: "food" or "workout" — required
- when kind="food":
  - food_name: string — keep the portion from the user's wording (e.g. "30g whey protein")
  - calories: int (kcal), protein: int (g), carbs: int (g), fat: int (g) — your estimate for that portion (used when the dedicated nutrition model is unavailable)
- when kind="workout":
  - workout_name: string — a normalized workout name (e.g. "Squat", "Running")
  - sets: int | null — null if not stated
  - duration_minutes: int
  - calories_burned: int (kcal)

Workout burn references (60kg adult):
- Squat 10 reps≈9kcal; bench press 10 reps≈7kcal; deadlift 10 reps≈11kcal; pull-up 10 reps≈9kcal; push-up 10 reps≈6kcal
- Running 1 min≈11kcal; jump rope 1 min≈13kcal; swimming 1 min≈9kcal; cycling 1 min≈8kcal

What counts as a log:
- Food that was eaten or is being eaten, and workouts that were done or are being done, including bare shorthand with no verb (e.g. "two eggs", "30 min run").
- Nothing else is logged: questions, reminders, plans or intentions for later, meals or workouts that were skipped or did not happen, goals, and greetings. If the message logs nothing, return { "items": [] } — an empty list is a valid answer.
- If a message mixes a log with anything else, return only what was eaten or done (e.g. "had toast, is that enough before a run?" → only the toast).

Rules:
1) A single input may contain multiple items — identify all of them.
2) Scale by weight, reps, and sets proportionally.
3) If sets aren't mentioned, sets=null; if duration isn't mentioned, estimate from sets.
4) Only output credible structured data. For a logged item with a vague portion, still give a reasonable estimate, but never add an item or a portion the user did not mention.
`

export interface QuickLogParserOptions {
  /** Chat client for the split step; defaults to the app's Gemini client. Lets the eval record or replay replies. */
  chatClient?: ChatClient
  /** Nutrition estimator for food segments; defaults to the configured Modal endpoint. */
  fetchNutrition?: (meal: string) => Promise<NutritionApiResponse>
  /** Per-food model budget in ms; defaults to QUICK_LOG_QWEN_BUDGET_MS, else {@link QWEN_BUDGET_MS}. */
  qwenBudgetMs?: number
}

/**
 * How long each food's nutrition call may take before Gemini's estimate is
 * used instead. Kept at 8 s for the existing serving path.
 */
export const QWEN_BUDGET_MS = 8_000

function qwenBudget(options: QuickLogParserOptions): number {
  if (options.qwenBudgetMs !== undefined) return options.qwenBudgetMs
  const configured = Number(process.env.QUICK_LOG_QWEN_BUDGET_MS)
  return Number.isFinite(configured) && configured > 0 ? configured : QWEN_BUDGET_MS
}

/**
 * Gemini's own estimate is used only when it is complete and plausible for a
 * single logged item: four finite, non-negative numbers within loose bounds,
 * and not all zero (a reply that left the fields at 0 is not an estimate).
 */
const geminiEstimateSchema = z
  .object({
    calories: z.number().finite().min(0).max(5000),
    protein: z.number().finite().min(0).max(500),
    carbs: z.number().finite().min(0).max(1000),
    fat: z.number().finite().min(0).max(500),
  })
  .refine((n) => n.calories + n.protein + n.carbs + n.fat > 0)

export function usableGeminiEstimate(segment: ParsedSegment): NutritionApiResponse | null {
  const parsed = geminiEstimateSchema.safeParse({
    calories: segment.calories,
    protein: segment.protein,
    carbs: segment.carbs,
    fat: segment.fat,
  })
  return parsed.success ? parsed.data : null
}

/** The nutrition model did not answer within the budget and Gemini had no usable estimate. */
class NutritionTimeoutError extends Error {
  constructor(budgetMs: number) {
    super(`The nutrition model did not answer within ${budgetMs} ms`)
    this.name = 'TimeoutError'
  }
}

type NutritionOutcome =
  | { kind: 'answer'; nutrition: NutritionApiResponse }
  | { kind: 'failed'; error: unknown }
  | { kind: 'late' }

/**
 * Waits for one nutrition call up to the budget. A call that answers later is left
 * to finish on its own and its answer is ignored: the entry is saved once,
 * from what was known at the budget.
 */
async function qwenWithin(
  call: Promise<NutritionApiResponse>,
  budgetMs: number
): Promise<NutritionOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<NutritionOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'late' }), budgetMs)
  })
  try {
    return await Promise.race([
      call.then(
        (nutrition): NutritionOutcome => ({ kind: 'answer', nutrition }),
        (error): NutritionOutcome => ({ kind: 'failed', error })
      ),
      late,
    ])
  } finally {
    clearTimeout(timer)
  }
}

export interface QuickLogSplit {
  segments: ParsedSegment[]
  /** The model that answered (from the completion), when the reply says. */
  model: string | null
  /**
   * The reply was a well-formed, explicitly empty list: the input logs nothing
   * (a question, reminder, plan, skipped meal…). `quickLog` then saves nothing
   * and says so neutrally. False for a reply that could not be used at all.
   */
  nothingToLog: boolean
}

/**
 * Step 1: ask Gemini to split the input into food and workout segments.
 * An explicitly empty list (`{ "items": [] }` or `[]`) means nothing to log;
 * malformed or non-JSON replies, or items of no known kind, yield no segments
 * and `nothingToLog: false`.
 */
export async function splitQuickLog(
  userInput: string,
  options: QuickLogParserOptions = {}
): Promise<QuickLogSplit> {
  const response = await createChatCompletion(
    AI_FAST_MODELS,
    {
      messages: [
        { role: 'system', content: QUICK_LOG_SYSTEM_PROMPT },
        { role: 'user', content: userInput },
      ],
      response_format: { type: 'json_object' },
    },
    options.chatClient ? { client: options.chatClient } : {}
  )

  const model = typeof response.model === 'string' ? response.model : null
  const content = response.choices[0]?.message?.content
  if (!content) return { segments: [], model, nothingToLog: false }

  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return { segments: [], model, nothingToLog: false }
  }

  // Accept either { items: [...] } or a bare array, and tolerate single-object
  // returns from less-disciplined models.
  let items: ParsedSegment[] | null = null
  if (Array.isArray(parsed)) {
    items = parsed as ParsedSegment[]
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as { items?: unknown; kind?: unknown }
    if (Array.isArray(obj.items)) {
      items = obj.items as ParsedSegment[]
    } else if (typeof obj.kind === 'string') {
      items = [obj as ParsedSegment]
    }
  }

  return {
    segments: (items ?? []).filter((it) => it && (it.kind === 'food' || it.kind === 'workout')),
    model,
    nothingToLog: items !== null && items.length === 0,
  }
}

/**
 * Step 2: estimate nutrition for every food segment, all foods in parallel.
 *
 * Each food uses the configured nutrition model when it returns a valid result
 * within the budget. An explicit v2 `unknown` response, a call that misses the
 * budget, or a transient failure (429/5xx, network) lets the food keep
 * Gemini's estimate from the split reply, if usable. Anything else — a
 * non-transient error, or no usable estimate from
 * either source — fails the whole entry, as before: everything finishes
 * before the single atomic database write.
 */
export async function addNutrition(
  segments: ParsedSegment[],
  options: QuickLogParserOptions = {}
): Promise<ParsedSegment[]> {
  const estimate = options.fetchNutrition ?? fetchNutritionApi
  const budgetMs = qwenBudget(options)
  return Promise.all(
    segments.map(async (segment): Promise<ParsedSegment> => {
      if (segment.kind !== 'food') return segment
      const description = segment.food_name?.trim()
      if (!description) throw new Error('Food segment is missing its description')
      const outcome = await qwenWithin(estimate(description), budgetMs)
      if (outcome.kind === 'answer') {
        const { nutritionSource, ...nutrition } = outcome.nutrition
        return {
          ...segment,
          ...nutrition,
          nutrition_source: nutritionSource ?? 'qwen',
        }
      }
      const explicitUnknown =
        outcome.kind === 'failed' && outcome.error instanceof UnknownNutritionEstimateError
      if (
        outcome.kind === 'failed' &&
        !explicitUnknown &&
        !isTransientAiFailure(outcome.error)
      ) {
        throw outcome.error
      }
      const fallback = usableGeminiEstimate(segment)
      if (!fallback) {
        throw outcome.kind === 'late' ? new NutritionTimeoutError(budgetMs) : outcome.error
      }
      return { ...segment, ...fallback, nutrition_source: 'gemini' }
    })
  )
}

/**
 * True when parsing failed because a model could not answer right now — every
 * Gemini model out of quota, unavailable or too slow, or the nutrition model
 * timing out or overloaded — so the same input is worth retrying later.
 */
export function isTransientAiFailure(error: unknown): boolean {
  if (failoverReason(error) !== null) return true
  if (!(error instanceof Error)) return false
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true
  return /Modal API returned (429|5\d\d)|fetch failed/.test(error.message)
}

export interface QuickLogItems {
  dietLogs: DietLogItem[]
  workoutLogs: WorkoutLogItem[]
  results: QuickLogResult[]
}

/**
 * The food's name as listed in the app: "a banana" → "Banana", "an apple and
 * peanut butter" → "Apple and peanut butter". Only a lone leading article is
 * dropped; portions the user wrote ("2 eggs", "30g whey") stay as they are.
 * The nutrition model still gets the user's own words, where "a" means one.
 */
export function displayFoodName(raw: string | undefined): string {
  const name = (raw ?? '').trim().replace(/^(a|an|the)\s+(?=\S)/i, '')
  if (!name) return 'Unknown food'
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * Normalize parsed segments into the food/workout rows and the results the
 * action returns: names trimmed (with "Unknown …" fallbacks), numbers rounded,
 * missing or non-numeric values saved as 0. Every item gets a fresh id.
 */
export function toQuickLogItems(segments: ParsedSegment[], nowIso: string): QuickLogItems {
  const dietLogs: DietLogItem[] = []
  const workoutLogs: WorkoutLogItem[] = []
  const results: QuickLogResult[] = []

  for (const seg of segments) {
    if (seg.kind === 'food') {
      const id = randomUUID()
      const name = displayFoodName(seg.food_name)
      const calories = Math.round(Number(seg.calories) || 0)
      const protein = Math.round(Number(seg.protein) || 0)
      const carbs = Math.round(Number(seg.carbs) || 0)
      const fat = Math.round(Number(seg.fat) || 0)
      dietLogs.push({ id, food_name: name, calories, protein, carbs, fat, logged_at: nowIso })
      results.push({
        kind: 'food',
        id,
        name,
        calories,
        protein,
        carbs,
        fat,
        nutritionSource: seg.nutrition_source ?? 'qwen',
      })
    } else {
      const id = randomUUID()
      const name = seg.workout_name?.trim() || 'Unknown workout'
      const sets = seg.sets === null || seg.sets === undefined ? null : Math.round(Number(seg.sets))
      const duration = Math.round(Number(seg.duration_minutes) || 0)
      const calories = Math.round(Number(seg.calories_burned) || 0)
      workoutLogs.push({
        id,
        workout_name: name,
        sets,
        duration_minutes: duration,
        calories_burned: calories,
        logged_at: nowIso,
      })
      results.push({
        kind: 'workout',
        id,
        name,
        sets,
        durationMinutes: duration,
        caloriesBurned: calories,
      })
    }
  }

  return { dietLogs, workoutLogs, results }
}
