'use client'

import { repsLabel } from '@/lib/plans/types'
import { targetSets, type ExerciseProgress } from '@/lib/training/session-state'

interface ExerciseListProps {
  title: string
  exercises: ExerciseProgress[]
  /** Which of them are shown: from this one, up to but without `to`. */
  from: number
  to: number
  onOpen: (idx: number) => void
}

/** The exercises before or after the one on the screen. */
export function ExerciseList({ title, exercises, from, to, onOpen }: ExerciseListProps) {
  if (to <= from) return null
  return (
    <section className="mt-6">
      <h3 className="pb-1 text-sm text-muted-foreground">{title}</h3>
      <ul>
        {exercises.slice(from, to).map((ex, i) => {
          const reps = repsLabel(ex.exercise.reps_min, ex.exercise.reps_max)
          const logged = ex.completedSets.length
          return (
            <li key={from + i}>
              <button
                type="button"
                onClick={() => onOpen(from + i)}
                className="-mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-center justify-between gap-3 rounded-2xl px-3 py-1.5 text-left text-[15px] transition-colors hover:bg-secondary"
              >
                <span className="min-w-0 truncate">{ex.exercise.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {logged > 0
                    ? `${logged} of ${targetSets(ex)} done`
                    : reps
                      ? `${targetSets(ex)} × ${reps}`
                      : `${targetSets(ex)} ${targetSets(ex) === 1 ? 'set' : 'sets'}`}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
