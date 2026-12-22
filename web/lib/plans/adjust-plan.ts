/**
 * Adjusting a plan with AI: what the model is told about the current week, and
 * how its reply is matched to that week again. Pure, so every way a reply can
 * go wrong is covered by tests.
 *
 * Weights are never taken from the reply. An exercise keeps its own weight as
 * long as it is still the same exercise; anything else has none until the user
 * enters one.
 */

import type { PlanDay, PlanExercise } from './types'

/** Longest plan goal or adjustment request, in characters. */
export const PLAN_REQUEST_MAX_LENGTH = 1000

/** Longest current week, as sent to the model, in characters. A full one is about 6,000. */
export const PLAN_WEEK_MAX_LENGTH = 20_000

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** Added after the plan prompt, so that its format and safety rules also hold here. */
export const ADJUST_RULES = `You are adjusting the user's current plan, not designing a new one. Any safety rules above still come first.
- The current week is given as JSON. Reply with the full week in the format above, and add two fields: "day" (the weekday, e.g. "Monday") on every day, and "id" on every exercise.
- Change only what the adjustment request asks for. Return every other day and exercise exactly as given: same order, name, sets, reps and "id".
- Keep the "id" of an exercise that stays, also when it moves to another day. A replacement or new exercise has "id": null.
- Never reuse an "id", and never rename an exercise that stays.
- Do not return weights. The app keeps them for exercises that stay, and only the user can change them. If the request is about weights (such as "make bench lighter"), leave that part undone: do not change names, sets, reps or exercises instead.
- The limits on exercises per day, sets and reps apply only to what you add or change.
- Keep the plan's "name" and "description" unless the request or a safety rule changes them. Return "goal", "experience_level" and "duration_weeks" as given: the app keeps them.
- Where the original request and the current week differ, the current week is right.`

export interface AdjustContext {
  name: string
  description?: string | null
  goal?: string | null
  experience_level?: string | null
  duration_weeks?: number | null
  /** What the user first asked for; none for a plan made by hand. */
  aiPrompt?: string | null
  days: PlanDay[]
}

const exerciseId = (day: number, index: number) => `${WEEKDAYS[day]!.slice(0, 3)}${index + 1}`

/** The user message of an adjustment, or `null` when the plan is too long to send. */
export function adjustmentMessage(plan: AdjustContext, instruction: string): string | null {
  const current = JSON.stringify({
    name: plan.name,
    description: plan.description,
    goal: plan.goal,
    experience_level: plan.experience_level,
    duration_weeks: plan.duration_weeks,
    days: plan.days.map((day, d) => ({
      day: WEEKDAYS[d],
      name: day.name,
      rest_day: day.rest_day,
      exercises: day.exercises.map((ex, i) => ({
        id: exerciseId(d, i),
        name: ex.name,
        sets: ex.sets,
        reps_min: ex.reps_min,
        reps_max: ex.reps_max,
        weight_kg: ex.weight,
      })),
    })),
  })
  if (current.length > PLAN_WEEK_MAX_LENGTH) return null
  return [
    `Current plan: ${current}`,
    plan.aiPrompt ? `Original request: ${plan.aiPrompt.slice(0, PLAN_REQUEST_MAX_LENGTH)}` : null,
    `Adjustment request: ${instruction}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Tells exercises apart by name: "Pull-Up", "pull up" and "Pullup" are the same one. */
export function exerciseKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || name.trim()
}

type Raw = Record<string, unknown>
const asRecord = (value: unknown): Raw => (value && typeof value === 'object' ? (value as Raw) : {})
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (value == null || value === '') return fallback
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** An exercise the AI came up with. It has no weight: that is the user's to set. */
export function newExercise(raw: unknown): PlanExercise | null {
  const ex = asRecord(raw)
  const name = asText(ex.name)
  if (!name) return null
  const repsMin = clampInt(ex.reps_min, 1, 50, 8)
  return {
    name,
    sets: clampInt(ex.sets, 1, 8, 3),
    reps_min: repsMin,
    reps_max: clampInt(ex.reps_max, repsMin, 50, Math.max(repsMin, 12)),
    weight: null,
  }
}

/** An exercise of the current week with the sets and reps of the reply. */
function keptExercise(current: PlanExercise, raw: Raw, weight: number | null): PlanExercise {
  // Numbers sent back as they were stay so, also when outside the AI's limits.
  const pick = (key: 'sets' | 'reps_min' | 'reps_max', max: number): number | null => {
    const old = current[key] ?? null
    if (old !== null && raw[key] !== '' && Number(raw[key]) === old) return old
    const n = clampInt(raw[key], 1, max, NaN)
    return Number.isNaN(n) ? old : n
  }
  // Higher than for new exercises: the user may well have a plank of 90 "reps".
  const sets = pick('sets', 20)
  const repsMin = pick('reps_min', 300)
  let repsMax = pick('reps_max', 300)
  const repsChanged = repsMin !== (current.reps_min ?? null) || repsMax !== (current.reps_max ?? null)
  if (repsChanged && repsMin != null && repsMax != null) repsMax = Math.max(repsMin, repsMax)
  return { name: current.name, sets, reps_min: repsMin, reps_max: repsMax, weight }
}

export const sameNumbers = (a: PlanExercise, b: PlanExercise) =>
  (a.sets ?? null) === (b.sets ?? null) &&
  (a.reps_min ?? null) === (b.reps_min ?? null) &&
  (a.reps_max ?? null) === (b.reps_max ?? null)

/** Which weekday each day of the reply is, or `null` when that cannot be told. */
function weekdaysOf(reply: Raw[]): number[] | null {
  const labels = reply.map((day) => {
    const label = asText(day.day).slice(0, 3).toLowerCase()
    return label ? WEEKDAYS.findIndex((name) => name.toLowerCase().startsWith(label)) : null
  })
  if (labels.every((label) => label === null)) return reply.length === 7 ? labels.map((_, i) => i) : null
  const known = labels.filter((label): label is number => label !== null && label >= 0)
  return known.length === reply.length && new Set(known).size === known.length ? known : null
}

/**
 * The week after an adjustment: the reply's days, with everything that is still
 * the same exercise taken from the current week. A day the reply left out or
 * did not finish stays as it is. `null` when the reply cannot be lined up with
 * the week, or leaves nothing to train.
 */
export function reconcileWeek(current: PlanDay[], reply: unknown): PlanDay[] | null {
  if (!Array.isArray(reply) || reply.length === 0) return null
  const replyDays = reply.map(asRecord)
  const weekdays = weekdaysOf(replyDays)
  if (!weekdays) return null

  const answered = new Map<number, Raw>()
  replyDays.forEach((day, i) => {
    if (day.rest_day === true || Array.isArray(day.exercises)) answered.set(weekdays[i]!, day)
  })

  // Days that stay as they are keep their exercises to themselves.
  const olds = current.flatMap((day, d) =>
    answered.has(d)
      ? day.exercises.map((ex, i) => ({ id: exerciseId(d, i), d, i, key: exerciseKey(ex.name), ex, used: false }))
      : []
  )
  type Old = (typeof olds)[number]
  type Item = { d: number; i: number; id: string; key: string; raw: Raw; result: PlanExercise | null; matched: boolean }

  const items: Item[] = []
  for (const [d, day] of answered) {
    if (!Array.isArray(day.exercises)) continue
    // Marked as rest, yet with exercises: whichever of the two is new counts.
    if (day.rest_day === true && !current[d]!.rest_day) continue
    day.exercises.forEach((value: unknown, i) => {
      const raw = asRecord(value)
      const id = asText(raw.id)
      // An id without a name still says which exercise stays.
      const name = asText(raw.name) || (olds.find((old) => old.id === id)?.ex.name ?? '')
      if (name) items.push({ d, i, id, key: exerciseKey(name), raw: { ...raw, name }, result: null, matched: false })
    })
  }

  // Best evidence first, over the whole week, so that a weak match never takes
  // an exercise from a strong one. The name has to be the same every time: an
  // id on another exercise is a replacement, and its weight would be a guess.
  const evidence: Array<(item: Item, old: Old) => boolean> = [
    (item, old) => item.id === old.id && item.d === old.d,
    (item, old) => item.id === old.id,
    (item, old) => item.d === old.d && item.i === old.i,
    (item, old) => item.d === old.d && sameNumbers(keptExercise(old.ex, item.raw, null), old.ex),
    (item, old) => item.d === old.d,
    (item, old) => sameNumbers(keptExercise(old.ex, item.raw, null), old.ex),
    () => true,
  ]
  for (const fits of evidence) {
    for (const item of items) {
      if (item.matched) continue
      const found = olds.filter((old) => !old.used && old.key === item.key && fits(item, old))
      if (!found.length) continue
      const [old] = found
      const weight = old!.ex.weight ?? null
      // Two candidates with different weights: either could be meant.
      const certain = found.every((other) => (other.ex.weight ?? null) === weight)
      old!.used = true
      item.matched = true
      item.result = keptExercise(old!.ex, item.raw, certain ? weight : null)
    }
  }
  for (const item of items) item.result ??= newExercise(item.raw)

  const week = current.map((day, d): PlanDay => {
    const raw = answered.get(d)
    if (!raw) return day
    // The same exercise twice in a day is a slip, unless the numbers differ.
    const exercises = items
      .filter((item) => item.d === d)
      .filter(
        (item, i, all) =>
          item.matched ||
          !all.some(
            (other, j) =>
              other.key === item.key && (other.matched || j < i) && sameNumbers(other.result!, item.result!)
          )
      )
      .map((item) => item.result!)
    const rest = exercises.length === 0
    if (rest && day.rest_day) return day
    const said = asText(raw.name)
    const name = !rest && /^rest( day)?$/i.test(said) ? '' : said
    return {
      name:
        name && name.toLowerCase() !== day.name.toLowerCase()
          ? name
          : rest === day.rest_day
            ? day.name
            : name || (rest ? 'Rest' : `Training day ${d + 1}`),
      rest_day: rest,
      exercises,
    }
  })
  return week.some((day) => !day.rest_day) ? week : null
}
