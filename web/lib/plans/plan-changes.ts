/** What applying a week would change in another, day by day. */

import { exerciseKey, sameNumbers } from './adjust-plan'
import type { PlanDay, PlanExercise } from './types'

export type PlanChange =
  | { kind: 'added'; exercise: PlanExercise }
  | { kind: 'changed'; before: PlanExercise; after: PlanExercise }
  /** Came from, or went to, another weekday (0 = Monday). */
  | { kind: 'movedFrom'; before: PlanExercise; after: PlanExercise; day: number }
  | { kind: 'movedTo'; exercise: PlanExercise; day: number }
  | { kind: 'removed'; exercise: PlanExercise }

export interface DayChanges {
  /** The old name of a training day that has another one now. */
  wasCalled: string | null
  nowRest: boolean
  /** The exercises that stay are in another order. */
  reordered: boolean
  changes: PlanChange[]
}

export const sameExercise = (a: PlanExercise, b: PlanExercise) =>
  sameNumbers(a, b) && (a.weight ?? null) === (b.weight ?? null)

/** One entry per weekday; `null` for a day that stays as it is. */
export function planChanges(before: PlanDay[], after: PlanDay[]): (DayChanges | null)[] {
  const list = (days: PlanDay[]) =>
    days.flatMap((day, d) =>
      day.exercises.map((exercise, i) => ({ d, i, exercise, key: exerciseKey(exercise.name) }))
    )
  type Entry = ReturnType<typeof list>[number]
  const olds = list(before)
  const news = list(after)

  const pairs = new Map<Entry, Entry>()
  const used = new Set<Entry>()
  const fits: Array<(now: Entry, old: Entry) => boolean> = [
    (now, old) => now.d === old.d && sameExercise(now.exercise, old.exercise),
    (now, old) => now.d === old.d,
    (now, old) => sameExercise(now.exercise, old.exercise),
    () => true,
  ]
  for (const fit of fits) {
    for (const now of news) {
      if (pairs.has(now)) continue
      const old = olds.find((o) => !used.has(o) && o.key === now.key && fit(now, o))
      if (!old) continue
      pairs.set(now, old)
      used.add(old)
    }
  }
  const newPlace = new Map([...pairs].map(([now, old]) => [old, now]))

  return after.map((day, d) => {
    const changes: PlanChange[] = []
    const stayed: number[] = []
    for (const now of news.filter((n) => n.d === d)) {
      const old = pairs.get(now)
      if (!old) {
        changes.push({ kind: 'added', exercise: now.exercise })
      } else if (old.d !== d) {
        changes.push({ kind: 'movedFrom', before: old.exercise, after: now.exercise, day: old.d })
      } else {
        stayed.push(old.i)
        if (!sameExercise(old.exercise, now.exercise)) {
          changes.push({ kind: 'changed', before: old.exercise, after: now.exercise })
        }
      }
    }
    for (const old of olds.filter((o) => o.d === d)) {
      const now = newPlace.get(old)
      if (!now) changes.push({ kind: 'removed', exercise: old.exercise })
      else if (now.d !== d) changes.push({ kind: 'movedTo', exercise: old.exercise, day: now.d })
    }

    const was = before[d]
    const nowRest = day.rest_day && was?.rest_day === false
    const renamed = !day.rest_day && was?.rest_day === false && day.name !== was.name
    const wasCalled = renamed ? was.name : null
    const reordered = stayed.some((place, i) => i > 0 && place < stayed[i - 1]!)
    return changes.length || nowRest || wasCalled || reordered ? { wasCalled, nowRest, reordered, changes } : null
  })
}
