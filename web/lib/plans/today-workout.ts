/**
 * Pick today's session from a JSON plan structure.
 *
 * Plans store a 7-element `days` array (Monday → Sunday). Today's session is
 * simply `days[todayIndex]`; a day is "rest" when flagged or empty.
 * Pure: the weekday is passed in, so callers decide which calendar "today" is.
 */

import { exerciseKey } from './adjust-plan'
import {
  formatPlanExercise,
  normalizePlanStructure,
  type PlanDay,
  type PlanStructure,
} from './types'

export interface TodayWorkoutExercise {
  /** Synthetic, stable-per-render id (no DB rows anymore). */
  id: string
  /** Pre-formatted "name N sets A-B reps" line. */
  text: string
  exerciseName: string
  sets?: number | null
  repsMin?: number | null
  repsMax?: number | null
  weight?: number | null
}

export interface TodayWorkoutResult {
  todayDay: PlanDay | null
  /** ISO weekday position 1..7 (1 = Mon, 7 = Sun). */
  dayIndex: number
  isRestDay: boolean
  exercises: TodayWorkoutExercise[]
}

/**
 * Compute today's workout (or rest day) from a plan structure.
 *
 * @param structure - the active plan's JSON structure (or anything coercible)
 * @param todayIndex - Monday-first weekday index (0 = Mon … 6 = Sun) of the
 *   app's calendar day; use `weekdayIndex(getTodayDate())`, not the runtime
 *   clock's local weekday, so it agrees with the dates logs are written to
 * @returns null when the plan has no days at all
 */
export function calculateTodayWorkout(
  structure: PlanStructure | unknown | null | undefined,
  todayIndex: number
): TodayWorkoutResult | null {
  if (!structure) return null
  const { days } = normalizePlanStructure(structure)
  if (days.length === 0) return null

  const idx = todayIndex
  const day = days[idx] ?? null
  if (!day) return null

  const isRestDay = day.rest_day || day.exercises.length === 0
  const exercises: TodayWorkoutExercise[] = isRestDay
    ? []
    : day.exercises.map((ex, i) => ({
        id: `${idx}-${i}`,
        text: formatPlanExercise(ex),
        exerciseName: ex.name,
        sets: ex.sets ?? undefined,
        repsMin: ex.reps_min ?? undefined,
        repsMax: ex.reps_max ?? undefined,
        weight: ex.weight ?? undefined,
      }))

  return { todayDay: day, dayIndex: idx + 1, isRestDay, exercises }
}

/**
 * Whether the name of today's workout stands for this workout alone. A finished one is
 * stored under its plan and name, so it cannot be told from another day of the plan
 * that has the same name and other exercises, sets, reps or weights.
 */
export function isNameUnique(structure: unknown, todayIndex: number): boolean {
  const { days } = normalizePlanStructure(structure)
  const today = days[todayIndex]
  if (!today) return false
  const content = (day: PlanDay) =>
    JSON.stringify(
      day.exercises.map((ex) => [ex.name, ex.sets, ex.reps_min, ex.reps_max, ex.weight].map((v) => v ?? null))
    )
  return days.every(
    (day) => day.rest_day || day.name !== today.name || content(day) === content(today)
  )
}

/**
 * Whether a workout of this plan that was trained today is today's one. By name; or,
 * when no day has its name any more, by its exercises: with at least half of them in
 * today's workout the day was renamed after, or during, the workout. With others it
 * was replaced, and so it counts when the exercises are not known.
 */
export function isTodaysWorkout(
  trained: { name: string; exercises?: string[] },
  today: { name: string; exercises: string[] },
  structure: unknown
): boolean {
  if (trained.name === today.name) return true
  if (!structure || normalizePlanStructure(structure).days.some((day) => day.name === trained.name)) return false
  const planned = new Set(today.exercises.map(exerciseKey))
  const done = new Set(trained.exercises?.map(exerciseKey))
  return done.size > 0 && [...done].filter((key) => planned.has(key)).length * 2 >= done.size
}

export interface NextWorkout {
  day: PlanDay
  /** 1 is tomorrow, 7 the same weekday next week. */
  inDays: number
}

/** The first day after today with a workout; the plan starts over each Monday. */
export function findNextWorkout(structure: unknown, todayIndex: number): NextWorkout | null {
  const { days } = normalizePlanStructure(structure)
  for (let inDays = 1; inDays <= 7; inDays++) {
    const day = days[(todayIndex + inDays) % 7]!
    if (!day.rest_day) return { day, inDays }
  }
  return null
}
