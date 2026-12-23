import { isHeavier, liftedIn, type GymUnit } from '@/lib/units'

/** One set as it was lifted. `null`: not entered (no weight usually means bodyweight). */
export interface SetValues {
  weightKg: number | null
  reps: number | null
}

/** What earlier workouts say about one exercise. */
export interface ExerciseHistory {
  /** {@link exerciseKey} of the name. */
  key: string
  /** The day it was last done, `YYYY-MM-DD`, and every set of it that day's workout has. */
  lastDate: string
  lastSets: SetValues[]
  /**
   * The most reps ever done at each weight, for telling whether a set is a new
   * best. `null`: not all earlier workouts were read, so nothing can be claimed.
   */
  bests: SetValues[] | null
}

/** A finished workout and its sets, as they are stored. */
export interface StoredWorkout {
  date: string
  logged_at: string
  workout_set_logs: {
    exercise_name: string
    set_number: number
    weight_kg: number | null
    reps: number | null
  }[]
}

/**
 * Training used to save an exercise as the plan displays it ("Bench Press 4 sets
 * 6-8 reps 70kg", see `formatPlanExercise`), so its stored name changed with the
 * plan. Only that exact ending is taken off, and only when it has the sets: a
 * weight alone can be part of a name ("Kettlebell Swing 24kg").
 */
const PLAN_ENDING =
  /^(.+?) \d+(?:\.\d+)? sets(?: \d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)? reps)?(?: \d+(?:\.\d+)?kg)?$/

/** The exercise's own name, without the sets, reps and weight old rows carry. */
export function plainExerciseName(name: string): string {
  const tidy = name.trim().replace(/\s+/g, ' ')
  return PLAN_ENDING.exec(tidy)?.[1] ?? tidy
}

/** The same for every spelling that counts as this exercise. Never merges similar names. */
export const exerciseKey = (name: string) =>
  plainExerciseName(name.normalize('NFKC')).toLowerCase()

/** What earlier workouts hold about each of `names`. An exercise never done is left out. */
export function buildExerciseHistory(
  names: string[],
  workouts: StoredWorkout[],
  /** Whether `workouts` is everything there is. */
  complete: boolean
): ExerciseHistory[] {
  const wanted = new Set(names.map(exerciseKey))
  const found = new Map<string, ExerciseHistory & { reps: Map<number | null, number | null> }>()

  const newestFirst = [...workouts].sort(
    (a, b) => b.date.localeCompare(a.date) || Date.parse(b.logged_at) - Date.parse(a.logged_at)
  )
  for (const workout of newestFirst) {
    const sets = new Map<string, SetValues[]>()
    for (const row of [...workout.workout_set_logs].sort((a, b) => a.set_number - b.set_number)) {
      const key = exerciseKey(row.exercise_name)
      if (!wanted.has(key) || (row.weight_kg == null && row.reps == null)) continue
      sets.set(key, [...(sets.get(key) ?? []), { weightKg: row.weight_kg, reps: row.reps }])
    }
    for (const [key, done] of sets) {
      const entry = found.get(key) ?? {
        key,
        lastDate: workout.date,
        lastSets: done,
        bests: null,
        reps: new Map(),
      }
      for (const { weightKg, reps } of done) {
        const before = entry.reps.get(weightKg)
        // Reps nobody entered could have been any number, so they stay unknown.
        const unknown = reps == null || before === null
        entry.reps.set(weightKg, unknown ? null : Math.max(before ?? 0, reps))
      }
      found.set(key, entry)
    }
  }

  return [...found.values()].map(({ reps, ...entry }) => ({
    ...entry,
    bests: complete ? [...reps].map(([weightKg, most]) => ({ weightKg, reps: most })) : null,
  }))
}

/**
 * Whether a set is a real improvement on everything done before it: more weight
 * than ever, or more reps than ever at a weight used before, unless a heavier set
 * already had as many. Bodyweight sets compare only with each other, because a
 * missing weight may also be one that was not entered. With nothing to compare
 * to there is no best. A weight that only differs by its rounding to lb is the same.
 */
export function isBestYet(set: SetValues, before: SetValues[]): boolean {
  if (!set.reps) return false
  const reps = set.reps
  const weight = set.weightKg || null
  const comparable = before
    .map((other) => ({ weight: other.weightKg || null, reps: other.reps ?? Infinity }))
    // Zero reps is an attempt, not something that was lifted.
    .filter((other) => other.reps > 0 && (other.weight === null) === (weight === null))
  if (comparable.length === 0) return false

  const load = weight ?? 0
  if (comparable.some((other) => !isHeavier(load, other.weight ?? 0) && other.reps >= reps)) return false
  return (
    comparable.every((other) => isHeavier(load, other.weight ?? 0)) ||
    comparable.some(
      ({ weight: other }) => !isHeavier(load, other ?? 0) && !isHeavier(other ?? 0, load)
    )
  )
}

/**
 * The sets of a workout with its exercises in order, which the table has no column for: rows
 * of one save share their time and come as written, and an edit in Record puts them a
 * millisecond apart (`editWorkoutSets`).
 */
export const inSavedOrder = <T extends { logged_at: string }>(rows: T[]): T[] =>
  [...rows].sort((a, b) => Date.parse(a.logged_at) - Date.parse(b.logged_at))

/** "70kg × 8, 8, 7", with a new part wherever the weight shown changes. */
export function describeSets(sets: SetValues[], unit: GymUnit): string {
  const parts: { weight: number | null; reps: number[] }[] = []
  for (const { weightKg, reps } of sets) {
    const open = parts.at(-1)
    const weight = weightKg === null ? null : liftedIn(weightKg, unit)
    if (open && open.weight === weight && open.reps.length > 0 && reps != null) {
      open.reps.push(reps)
    } else {
      parts.push({ weight, reps: reps == null ? [] : [reps] })
    }
  }
  return parts
    .map(({ weight, reps }) => {
      const list = reps.join(', ')
      if (weight === null) return `${list} ${list === '1' ? 'rep' : 'reps'}`
      return list ? `${weight}${unit} × ${list}` : `${weight}${unit}`
    })
    .join(' · ')
}
