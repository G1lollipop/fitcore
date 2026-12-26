import { TRAINING_LIMITS } from '@/lib/training/limits'
import type { PlanDay, PlanExercise } from './types'

export type ExerciseField = 'name' | 'sets' | 'reps' | 'weight'

/** A name the AI wrote, cut to what can be stored; never in the middle of an emoji. */
export const cutName = (name: string) =>
  name.slice(0, TRAINING_LIMITS.nameLength).replace(/[\uD800-\uDBFF]$/, '').trimEnd()

const isWhole = (value: number, most: number) =>
  Number.isInteger(value) && value >= 1 && value <= most

/**
 * The fields of an exercise that cannot be planned; the forms and the server share this.
 * A blank number is fine. What is in the plan already (`stored`) stays allowed, so that a
 * plan from before these limits can still be edited.
 */
export function exerciseProblems(ex: PlanExercise, stored: PlanDay[] = []): ExerciseField[] {
  const { nameLength, sets, reps, weightKg } = TRAINING_LIMITS
  const { reps_min: min, reps_max: max } = ex
  const problems: ExerciseField[] = []
  const check = (field: ExerciseField, ok: boolean, inPlan: (old: PlanExercise) => boolean) => {
    if (!ok && !stored.some((day) => day.exercises.some(inPlan))) problems.push(field)
  }
  check('name', ex.name.length <= nameLength, (old) => old.name === ex.name)
  check('sets', ex.sets == null || isWhole(ex.sets, sets), (old) => old.sets === ex.sets)
  const each = [min, max].every(
    (value) =>
      value == null ||
      isWhole(value, reps) ||
      stored.some((day) =>
        day.exercises.some((old) => old.reps_min === value || old.reps_max === value)
      )
  )
  if (!each) problems.push('reps')
  else {
    check(
      'reps',
      min == null || max == null || min <= max,
      (old) => old.reps_min === min && old.reps_max === max
    )
  }
  check(
    'weight',
    ex.weight == null || (ex.weight >= 0 && ex.weight <= weightKg),
    (old) => old.weight === ex.weight
  )
  return problems
}

/** Whether a normalized week can be stored in place of `stored`. */
export function fitsPlanLimits(days: PlanDay[], stored: PlanDay[] = []): boolean {
  const { exercises: count, nameLength } = TRAINING_LIMITS
  const most = Math.max(count, ...stored.map((day) => day.exercises.length))
  return days.every(
    (day) =>
      (day.name.length <= nameLength || stored.some(({ name }) => name === day.name)) &&
      day.exercises.length <= most &&
      day.exercises.every((ex) => exerciseProblems(ex, stored).length === 0)
  )
}
