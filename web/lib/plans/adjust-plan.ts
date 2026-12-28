/**
 * Adjusting a plan with AI: what the model is told about the current week, and
 * how its reply is matched to that week again. Pure, so every way a reply can
 * go wrong is covered by tests.
 *
 * A finished weight is never taken from the reply. An exercise keeps its own as
 * long as it is still the same exercise; anything else has none. The reply can only
 * point out which exercise an amount in the user's own words is for:
 * `said-weights.ts` checks that amount and does the arithmetic.
 */

import type { Weigher } from './words/said-weights'
import { TRAINING_LIMITS } from '@/lib/training/limits'
import { weekdayIndex } from '@/lib/utils/date'
import { cutName } from './plan-limits'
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
- Never return a finished weight: the app keeps the weights of exercises that stay. For an amount of weight that the adjustment request itself names, use "weight_change" as described above, on every exercise it is meant for ("everything" is every exercise of the week), and change nothing else for it.
- If the request is about weights but names no amount (such as "make bench lighter"), leave that part undone: do not change names, sets, reps or exercises instead, and ask for the amount in "not_done".
- The request can refer to the earlier requests of this review: "make that 95" corrects an amount given before. Give the same "op" as for that request with the new number, and add "instead": true to "weight_change".
- To put something back, take it from the earlier version of the plan with its name, sets and reps. The app then finds its weight.
- "kind" can also be "undo": the user only wants the last change, or everything, taken back ("undo that", "I want my old plan back"). Return "days": [] then, and "all": true if they want the whole plan from before, not only the last change undone. To put back one exercise, change the plan instead.
- The plan repeats every week, and today's date is given for words like "tomorrow". Make a change that is meant for one day or one week all the same. The app itself says that it stays, so do not put that in "not_done".
- A wish for less that names no exercise or day ("too tiring", "make it easier"): take one set off every exercise that has more than 2, and keep the names, reps and weights. Never ask what to reduce. Never give more reps to make something easier: with the same weight that is harder.
- Equipment ("travelling, the hotel gym only has dumbbells up to 20 kg"): replace every exercise that needs something else with one for the same muscles that needs only what is there, or bodyweight, with "id": null and the equipment in its name ("Dumbbell Floor Press"). Keep what can be done there. The weight named is the heaviest one there is, never a "weight_change".
- A workout that moves to a day which already has one changes places with it, unless the user wants both on one day. No exercise may get lost.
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

/** What the request can refer to besides the plan on screen. */
export interface ReviewContext {
  /** The app's calendar day. */
  today?: string
  /** The user's requests before this one in the same review, oldest first. */
  earlier?: string[]
  /** The plan as it was before the review, when it is another one by now. */
  before?: PlanDay[] | null
}

/** So that the model need not work out the weekday. */
export const todayLine = (today: string) => `Today: ${WEEKDAYS[weekdayIndex(today)]}, ${today}`

const exerciseId = (day: number, index: number) => `${WEEKDAYS[day]!.slice(0, 3)}${index + 1}`

/** The user message of an adjustment, or `null` when the plan is too long to send. */
export function adjustmentMessage(
  plan: AdjustContext,
  instruction: string,
  { today, earlier = [], before }: ReviewContext = {}
): string | null {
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
  // Without ids: these exercises are not in the current week.
  const was =
    before &&
    JSON.stringify(
      before.map((day, d) => ({
        day: WEEKDAYS[d],
        name: day.name,
        exercises: day.exercises.map(({ name, sets, reps_min, reps_max }) => ({ name, sets, reps_min, reps_max })),
      }))
    )
  return [
    `Current plan: ${current}`,
    plan.aiPrompt ? `Original request: ${plan.aiPrompt.slice(0, PLAN_REQUEST_MAX_LENGTH)}` : null,
    was && was.length <= PLAN_WEEK_MAX_LENGTH ? `Earlier version of the plan: ${was}` : null,
    earlier.length ? `Earlier requests in this review: ${JSON.stringify(earlier)}` : null,
    today ? todayLine(today) : null,
    `Adjustment request: ${instruction}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Tells exercises apart by name: "Pull-Up", "pull up" and "Pullup" are the same one. */
export function exerciseKey(name: string): string {
  return (
    name
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '') || name.trim()
  )
}

type Raw = Record<string, unknown>
const asRecord = (value: unknown): Raw => (value && typeof value === 'object' ? (value as Raw) : {})
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (value == null || value === '') return fallback
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** An exercise the AI came up with. It has a weight only if the user named one. */
export function newExercise(raw: unknown, weigher?: Weigher): PlanExercise | null {
  const ex = asRecord(raw)
  const name = cutName(asText(ex.name))
  if (!name) return null
  const repsMin = clampInt(ex.reps_min, 1, 50, 8)
  return {
    name,
    sets: clampInt(ex.sets, 1, 8, 3),
    reps_min: repsMin,
    reps_max: clampInt(ex.reps_max, repsMin, 50, Math.max(repsMin, 12)),
    weight: weigher?.weigh(name, ex.weight_change, null) ?? null,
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

/** In a request for easier work, or about pain: no more sets, and no more reps with the same weight. */
function notHarder(current: PlanExercise, now: PlanExercise, weigher?: Weigher): PlanExercise {
  if (!weigher?.gentle) return now
  const more = (key: 'sets' | 'reps_min' | 'reps_max') =>
    current[key] != null && now[key] != null && now[key] > current[key] && !weigher.named(current.name, now[key])
  const result = { ...now }
  if (more('sets')) {
    weigher.keeps(current.name, 'sameSets')
    result.sets = current.sets
  }
  const lighter = !!now.weight && !!current.weight && now.weight < current.weight
  if (!lighter && (more('reps_min') || more('reps_max'))) {
    weigher.keeps(current.name, 'sameReps')
    Object.assign(result, { reps_min: current.reps_min ?? null, reps_max: current.reps_max ?? null })
  }
  return result
}

const setsOf = (exercises: PlanExercise[]) => exercises.reduce((sum, ex) => sum + (ex.sets ?? 3), 0)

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
 * did not finish stays as it is. An exercise that was only in the week `before` this
 * review comes back with its weight. `null` when the reply cannot be lined up with
 * the week, or leaves nothing to train.
 */
export function reconcileWeek(
  current: PlanDay[],
  reply: unknown,
  { weigher, before }: { weigher?: Weigher; before?: PlanDay[] | null } = {}
): PlanDay[] | null {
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
  type Item = {
    d: number
    i: number
    id: string
    key: string
    raw: Raw
    result: PlanExercise | null
    matched: boolean
    from: number
  }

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
      if (name)
        items.push({ d, i, id, key: exerciseKey(name), raw: { ...raw, name }, result: null, matched: false, from: d })
    })
  }

  const earlier = (before ?? []).flatMap((day) => day.exercises)
  /** The one weight an exercise had before the review; none when it had several. */
  const weightBefore = (key: string) => {
    const had = new Set(earlier.filter((ex) => exerciseKey(ex.name) === key).map((ex) => ex.weight ?? null))
    return had.size === 1 ? [...had][0]! : null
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
      item.from = old!.d
      const now = weigher
        ? weigher.weigh(old!.ex.name, item.raw.weight_change, certain ? weight : null, weightBefore(item.key))
        : certain
          ? weight
          : null
      item.result = notHarder(old!.ex, keptExercise(old!.ex, item.raw, now), weigher)
    }
  }
  for (const item of items) {
    if (item.result) continue
    // Put back, not a second one beside the one that stays.
    const stays = current.some((day) => day.exercises.some((ex) => exerciseKey(ex.name) === item.key))
    const back = stays ? undefined : earlier.find((ex) => exerciseKey(ex.name) === item.key)
    const weight = weightBefore(item.key)
    item.result = back
      ? notHarder(
          back,
          keptExercise(back, item.raw, weigher?.weigh(back.name, item.raw.weight_change, weight) ?? weight),
          weigher
        )
      : newExercise(item.raw, weigher)
  }

  /** What is new on a day may only take the place of something: fewer sets of it, or none. */
  const withinSets = (d: number, listed: Item[]): PlanExercise[] => {
    if (current[d]!.rest_day && weigher!.lightDay) return listed.map((item) => item.result!)
    // A day that moved brings its own sets, and what was there before this review may come back.
    const days = new Set([d, ...listed.map((item) => item.from)])
    const most = Math.max(
      ...[...days].flatMap((from) => [current[from], before?.[from]]).map((day) => setsOf(day?.exercises ?? []))
    )
    let left = most - setsOf(listed.filter((item) => item.matched).map((item) => item.result!))
    return listed.flatMap((item) => {
      const ex = item.result!
      if (item.matched || weigher!.named(ex.name, ex.sets)) return [ex]
      const sets = Math.max(0, Math.min(ex.sets ?? 3, left))
      left -= sets
      if (sets < (ex.sets ?? 3)) weigher!.keeps(ex.name, 'sameSets')
      return sets ? [{ ...ex, sets }] : []
    })
  }

  const weekWith = (limited: boolean) =>
    current.map((day, d): PlanDay => {
      const raw = answered.get(d)
      if (!raw) return day
      // The same exercise twice in a day is a slip, unless the numbers differ.
      const listed = items
        .filter((item) => item.d === d)
        .filter(
          (item, i, all) =>
            item.matched ||
            !all.some(
              (other, j) =>
                other.key === item.key && (other.matched || j < i) && sameNumbers(other.result!, item.result!)
            )
        )
      const exercises = (limited ? withinSets(d, listed) : listed.map((item) => item.result!)).slice(
        0,
        Math.max(TRAINING_LIMITS.exercises, day.exercises.length)
      )
      const rest = exercises.length === 0
      if (rest && day.rest_day) return day
      const said = asText(raw.name) === day.name ? day.name : cutName(asText(raw.name))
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
  const trains = (week: PlanDay[]) => week.some((day) => !day.rest_day)
  // Easy walking on a rest day may be all that is left, such as after an emergency.
  const week = [weekWith(!!weigher?.gentle), weekWith(false)].find(trains)
  return week ?? null
}
