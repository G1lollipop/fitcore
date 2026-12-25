import { TRAINING_LIMITS } from '@/lib/training/limits'
import type { PlanDay, PlanExercise } from './types'

const MOST = {
  sets: TRAINING_LIMITS.sets,
  reps_min: TRAINING_LIMITS.reps,
  reps_max: TRAINING_LIMITS.reps,
  weight: TRAINING_LIMITS.weightKg,
} satisfies Partial<Record<keyof PlanExercise, number>>

/**
 * Whether a normalized week can be stored. What is in the plan already (`stored`) stays
 * allowed, so that a plan from before these limits can still be edited.
 */
export function fitsPlanLimits(days: PlanDay[], stored: PlanDay[] = []): boolean {
  const { exercises: count, nameLength } = TRAINING_LIMITS
  const before = stored.flatMap((day) => day.exercises)
  const most = Math.max(count, ...stored.map((day) => day.exercises.length))
  return days.every(
    (day) =>
      (day.name.length <= nameLength || stored.some(({ name }) => name === day.name)) &&
      day.exercises.length <= most &&
      day.exercises.every(
        (ex) =>
          (ex.name.length <= nameLength || before.some(({ name }) => name === ex.name)) &&
          (Object.keys(MOST) as (keyof typeof MOST)[]).every((key) => {
            const value = ex[key]
            return (
              value == null ||
              (value >= 0 && value <= MOST[key]) ||
              before.some((old) => old[key] === value)
            )
          })
      )
  )
}
