/** Strength over time: the heaviest set of each exercise on every day it was trained. */

import { exerciseKey, plainExerciseName, type StoredWorkout } from '@/lib/metrics/training-history'
import { liftedIn, type GymUnit } from '@/lib/units'

/** How far back the strength lines reach, today included. */
export const STRENGTH_DAYS = 84

export interface StrengthPoint {
  date: string
  value: number
}

export interface StrengthLine {
  /** {@link exerciseKey} of the name. */
  key: string
  name: string
  /** `reps`: an exercise done without a weight, so its most reps in one set stand in. */
  unit: 'kg' | 'reps'
  /** One per day it was trained, oldest first. */
  points: StrengthPoint[]
}

/** A line's value and unit as the user sees them. Comparing is done on the stored ones. */
export function shownAmount(
  value: number,
  unit: StrengthLine['unit'],
  gym: GymUnit
): [value: number, unit: GymUnit | 'reps'] {
  return unit === 'reps' ? [value, unit] : [liftedIn(value, gym), gym]
}

/**
 * Every exercise in `workouts`, the most recently trained first. A set of zero
 * reps is an attempt, not something that was lifted. An exercise has one unit, and
 * sets without a weight are left out of a line in kilos: the weight may just not
 * have been entered. One day with a weight does not hide a history of reps.
 */
export function buildStrength(workouts: StoredWorkout[]): StrengthLine[] {
  const oldestFirst = [...workouts].sort(
    (a, b) => a.date.localeCompare(b.date) || Date.parse(a.logged_at) - Date.parse(b.logged_at)
  )
  const found = new Map<
    string,
    { name: string; kg: Map<string, number>; reps: Map<string, number> }
  >()
  for (const { date, workout_set_logs } of oldestFirst) {
    for (const { exercise_name, weight_kg, reps } of workout_set_logs) {
      if (reps === 0 || (!weight_kg && !reps)) continue
      const key = exerciseKey(exercise_name)
      const exercise = found.get(key) ?? { name: '', kg: new Map(), reps: new Map() }
      // The latest spelling is the one the user knows.
      exercise.name = plainExerciseName(exercise_name)
      const [best, value] = weight_kg ? [exercise.kg, weight_kg] : [exercise.reps, reps!]
      best.set(date, Math.max(best.get(date) ?? 0, value))
      found.set(key, exercise)
    }
  }
  return [...found]
    .map(([key, { name, kg, reps }]): StrengthLine => {
      const weighted = kg.size > 1 || (kg.size === 1 && reps.size < 2)
      return {
        key,
        name,
        unit: weighted ? 'kg' : 'reps',
        points: [...(weighted ? kg : reps)].map(([date, value]) => ({ date, value })),
      }
    })
    .sort((a, b) => b.points.at(-1)!.date.localeCompare(a.points.at(-1)!.date))
}
