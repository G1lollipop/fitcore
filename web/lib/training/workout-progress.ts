import { exerciseKey, isBestYet, type ExerciseHistory } from '@/lib/metrics/training-history'
import { targetSets, type ExerciseProgress } from '@/lib/training/session-state'

/** How far a workout is, and which of its sets are the best yet. */

export const isDone = (ex: ExerciseProgress) => ex.completedSets.length >= targetSets(ex)

/** Extra sets of one exercise do not make up for another's. */
export const countLeft = (exercises: ExerciseProgress[]) =>
  exercises.reduce((sum, ex) => sum + Math.max(0, targetSets(ex) - ex.completedSets.length), 0)

/** The next exercise with sets left, looking forward from `from` and then around. */
export function nextOpen(exercises: ExerciseProgress[], from: number): number | null {
  for (let i = 1; i <= exercises.length; i++) {
    const idx = (from + i) % exercises.length
    if (!isDone(exercises[idx])) return idx
  }
  return null
}

/** The sets of one exercise that beat both earlier workouts and what came before in this one. */
export function bestSetNumbers(
  exercises: ExerciseProgress[],
  current: number,
  history: ExerciseHistory | undefined
): Set<number> {
  const best = new Set<number>()
  if (!history?.bests) return best
  // A plan can list the same exercise twice.
  const elsewhere = exercises
    .filter((ex, i) => i !== current && exerciseKey(ex.exercise.name) === history.key)
    .flatMap((ex) => ex.completedSets)
  const { completedSets } = exercises[current]
  completedSets.forEach((set, i) => {
    const before = [
      ...history.bests!,
      ...completedSets.slice(0, i),
      ...elsewhere.filter((other) => other.loggedAt <= set.loggedAt),
    ]
    if (isBestYet(set, before)) best.add(set.setNumber)
  })
  return best
}

/** The names of the exercises with such a set, each once. */
export function bestExercises(
  exercises: ExerciseProgress[],
  histories: ExerciseHistory[] = []
): string[] {
  const names = new Map<string, string>()
  exercises.forEach(({ exercise: { name } }, i) => {
    const key = exerciseKey(name)
    const history = histories.find((h) => h.key === key)
    if (!names.has(key) && bestSetNumbers(exercises, i, history).size > 0) names.set(key, name)
  })
  return [...names.values()]
}
