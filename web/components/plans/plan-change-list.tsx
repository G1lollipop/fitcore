'use client'

import { useT } from '@/lib/i18n/provider'
import { sameExercise, type DayChanges, type PlanChange } from '@/lib/plans/plan-changes'
import type { PlanExercise } from '@/lib/plans/types'

/** "3 × 8–12 · 60 kg", from whatever is filled in. */
function numbers(ex: PlanExercise): string {
  const reps =
    ex.reps_min && ex.reps_max && ex.reps_min !== ex.reps_max
      ? `${ex.reps_min}–${ex.reps_max}`
      : ex.reps_max || ex.reps_min
  const work = [ex.sets, reps].filter(Boolean).join(' × ')
  return [work, ex.weight ? `${ex.weight} kg` : ''].filter(Boolean).join(' · ')
}

/** What an adjustment changes in one day, under that day's line in the review. */
export function PlanChangeList({ day, changes }: { day: string; changes: DayChanges }) {
  const t = useT()
  const text = t.planAdjust
  const weekdays = t.training.calendar.weekDaysMonFirst
  const beforeAfter = (before: PlanExercise, after: PlanExercise) =>
    sameExercise(before, after)
      ? numbers(after)
      : `${numbers(before) || '–'} → ${numbers(after) || '–'}`

  const line = (change: PlanChange) => {
    switch (change.kind) {
      case 'added':
        return [text.added, change.exercise.name, numbers(change.exercise)]
      case 'changed':
        return [text.changed, change.after.name, beforeAfter(change.before, change.after)]
      case 'movedFrom':
        return [text.movedFrom(weekdays[change.day]!), change.after.name, beforeAfter(change.before, change.after)]
      case 'movedTo':
        return [text.movedTo(weekdays[change.day]!), change.exercise.name, '']
      case 'removed':
        return [text.removed, change.exercise.name, '']
    }
  }

  const lines = [
    ...(changes.nowRest ? [[text.nowRest, '', '']] : []),
    ...(changes.wasCalled ? [[text.wasCalled, changes.wasCalled, '']] : []),
    ...changes.changes.map(line),
    ...(changes.reordered ? [[text.reordered, '', '']] : []),
  ]
  return (
    <ul aria-label={text.changesOn(day)} className="ml-[3.75rem] space-y-1 border-l-2 border-foreground pb-1 pl-3 text-sm">
      {lines.map(([what, name, detail], i) => (
        <li key={i} className="wrap-anywhere">
          <span className="text-muted-foreground">{what}</span>
          {name && (
            <>
              {' '}
              <span className={what === text.removed ? 'line-through' : 'font-bold'}>{name}</span>
            </>
          )}
          {detail && <span className="tabular-nums">{` ${detail}`}</span>}
        </li>
      ))}
    </ul>
  )
}
