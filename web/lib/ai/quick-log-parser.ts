/**
 * Quick Log parsing: turn one natural-language sentence into the food and
 * workout items that `quickLog` saves.
 *
 * Split out of `app/actions/quickLog.ts` (a `'use server'` module, where every
 * exported function becomes a public endpoint) so the offline evaluation in
 * `lib/ai/eval/eval-quick-log.ts` can run exactly the production parser — same
 * prompt, same model order, same normalization — without the save step.
 *
 * Flow: Gemini splits the input into segments → the Modal Qwen nutrition model
 * estimates each food segment → `toQuickLogItems` normalizes the segments into
 * the rows and results the action commits.
 */

import { randomUUID } from 'crypto'
import { createChatCompletion, type ChatClient } from '@/lib/ai/chat-completion'
import { AI_FAST_MODELS, failoverReason } from '@/lib/ai/model'
import { fetchNutritionApi, type NutritionApiResponse } from '@/lib/ai/nutrition-client'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

export type QuickLogFoodResult = {
  kind: 'food'
  id: string
  name: string
  calories: number
  protein: number
  carbs: number
  fat: number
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
}

export const QUICK_LOG_SYSTEM_PROMPT = `You are FitCore's quick-log parser. In one natural-language sentence the user may log both what they ate and what they did, so split it apart and accurately extract structured data for each item.

Return JSON: { "items": ParsedSegment[] }

Each ParsedSegment shape:
- kind: "food" or "workout" — required
- when kind="food":
  - food_name: string — keep the portion from the user's wording (e.g. "30g whey protein")
  - Do not estimate nutrition: a dedicated nutrition model handles each food item.
- when kind="workout":
  - workout_name: string — a normalized workout name (e.g. "Squat", "Running")
  - sets: int | null — null if not stated
  - duration_minutes: int
  - calories_burned: int (kcal)

Workout burn references (60kg adult):
- Squat 10 reps≈9kcal; bench press 10 reps≈7kcal; deadlift 10 reps≈11kcal; pull-up 10 reps≈9kcal; push-up 10 reps≈6kcal
- Running 1 min≈11kcal; jump rope 1 min≈13kcal; swimming 1 min≈9kcal; cycling 1 min≈8kcal

Rules:
1) A single input may contain multiple items — identify all of them.
2) Scale by weight, reps, and sets proportionally.
3) If sets aren't mentioned, sets=null; if duration isn't mentioned, estimate from sets.
4) Only output credible structured data; for vague inputs still give a reasonable estimate — never return empty.
`

export interface QuickLogParserOptions {
  /** Chat client for the split step; defaults to the app's Gemini client. Lets the eval record or replay replies. */
  chatClient?: ChatClient
  /** Nutrition estimator for food segments; defaults to the Modal Qwen endpoint. */
  fetchNutrition?: (meal: string) => Promise<NutritionApiResponse>
}

export interface QuickLogSplit {
  segments: ParsedSegment[]
  /** The model that answered (from the completion), when the reply says. */
  model: string | null
}

/**
 * Step 1: ask Gemini to split the input into food and workout segments.
 * Malformed or non-JSON replies yield no segments.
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
  if (!content) return { segments: [], model }

  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return { segments: [], model }
  }

  // Accept either { items: [...] } or a bare array, and tolerate single-object
  // returns from less-disciplined models.
  let items: ParsedSegment[] = []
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
    segments: items.filter((it) => it && (it.kind === 'food' || it.kind === 'workout')),
    model,
  }
}

/**
 * Step 2: estimate nutrition for every food segment with the specialized
 * nutrition model. All of it finishes before the atomic database write; one
 * failed estimate fails the whole entry.
 */
export async function addNutrition(
  segments: ParsedSegment[],
  options: QuickLogParserOptions = {}
): Promise<ParsedSegment[]> {
  const estimate = options.fetchNutrition ?? fetchNutritionApi
  return Promise.all(
    segments.map(async (segment) => {
      if (segment.kind !== 'food') return segment
      const description = segment.food_name?.trim()
      if (!description) throw new Error('Food segment is missing its description')
      const nutrition = await estimate(description)
      return { ...segment, ...nutrition }
    })
  )
}

/** Split and estimate: the segments `quickLog` turns into rows. */
export async function parseQuickLog(
  userInput: string,
  options: QuickLogParserOptions = {}
): Promise<ParsedSegment[]> {
  const { segments } = await splitQuickLog(userInput, options)
  return addNutrition(segments, options)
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
      const name = seg.food_name?.trim() || 'Unknown food'
      const calories = Math.round(Number(seg.calories) || 0)
      const protein = Math.round(Number(seg.protein) || 0)
      const carbs = Math.round(Number(seg.carbs) || 0)
      const fat = Math.round(Number(seg.fat) || 0)
      dietLogs.push({ id, food_name: name, calories, protein, carbs, fat, logged_at: nowIso })
      results.push({ kind: 'food', id, name, calories, protein, carbs, fat })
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
