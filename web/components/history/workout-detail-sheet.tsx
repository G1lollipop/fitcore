'use client'

import { useMemo } from 'react'
import type { WorkoutLogItem } from '@/app/actions/types'
import type { WorkoutSet } from '@/app/actions/training-history'
import { Button } from '@/components/ui/button'
import { LoadFailed } from '@/components/ui/load-failed'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { describeSets, exerciseKey, plainExerciseName } from '@/lib/metrics/training-history'
import { useWorkoutSets } from '@/lib/queries/training-history'
import { useGymUnit } from '@/components/units/units-context'
import { minutesOfDay } from '@/lib/utils/date'

/**
 * The sets under their exercise, exercises in the order they came back: the
 * table keeps no order of its own, but rows of one save come as they were written.
 */
function byExercise(sets: WorkoutSet[]) {
  const exercises = new Map<string, { name: string; sets: WorkoutSet[] }>()
  for (const set of sets) {
    const key = exerciseKey(set.exercise_name)
    const exercise = exercises.get(key) ?? { name: plainExerciseName(set.exercise_name), sets: [] }
    exercise.sets.push(set)
    exercises.set(key, exercise)
  }
  for (const exercise of exercises.values()) {
    exercise.sets.sort((a, b) => a.set_number - b.set_number)
  }
  return [...exercises.entries()]
}

interface WorkoutDetailSheetProps {
  /** The workout being looked at; `null` keeps the sheet closed. */
  log: WorkoutLogItem | null
  onClose: () => void
  onEdit: (log: WorkoutLogItem) => void
  /** For a workout with sets of its own. */
  onEditSets: (log: WorkoutLogItem) => void
}

/** One workout from Record: its numbers, and the sets if it was trained in the app. */
export function WorkoutDetailSheet({ log, onClose, onEdit, onEditSets }: WorkoutDetailSheetProps) {
  const t = useT()
  const gym = useGymUnit()
  const { data, isUnread, isFetching, refetch } = useWorkoutSets(log?.id ?? null)
  const exercises = useMemo(() => byExercise(data ?? []), [data])

  return (
    <Sheet open={log !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="max-h-[85dvh] rounded-t-2xl p-0">
        {log && (
          <>
            <SheetHeader className="px-5 pt-5 pb-3">
              <SheetTitle className="font-display text-2xl leading-tight font-bold wrap-anywhere">
                {log.workout_name}
              </SheetTitle>
              <SheetDescription>
                {[
                  clockLabel(minutesOfDay(log.logged_at)),
                  log.duration_minutes > 0 && `${log.duration_minutes} min`,
                  `${Math.round(log.calories_burned).toLocaleString('en-US')} kcal ${t.dashboard.overview.burned}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </SheetDescription>
            </SheetHeader>

            <SheetBody className="px-5">
              {data ? (
                exercises.length > 0 ? (
                  <ul>
                    {exercises.map(([key, { name, sets }]) => (
                      <li key={key} className="border-t border-border py-2.5">
                        <h3 className="text-[15px] font-bold wrap-anywhere">{name}</h3>
                        <ol className="mt-0.5">
                          {sets.map((set, i) => (
                            <li key={i} className="flex gap-3 text-[15px] leading-7">
                              <span className="w-4 shrink-0 text-muted-foreground">{i + 1}</span>
                              {describeSets([{ weightKg: set.weight_kg, reps: set.reps }], gym)}
                            </li>
                          ))}
                        </ol>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="border-t border-border py-3 text-[15px] text-muted-foreground">
                    {t.trainingHistory.noSets}
                  </p>
                )
              ) : isUnread ? (
                <LoadFailed
                  message={t.trainingHistory.setsFailed}
                  onRetry={() => void refetch()}
                  retrying={isFetching}
                  className="border-t border-border py-3"
                />
              ) : (
                <div className="space-y-3 border-t border-border py-3">
                  <Skeleton className="h-5 w-2/5" />
                  <Skeleton className="h-20 w-full" />
                </div>
              )}
            </SheetBody>

            <SheetFooter className="border-t border-border px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {exercises.length > 0 && (
                <Button
                  variant="outline"
                  className="h-12 text-base font-bold md:h-12"
                  onClick={() => onEditSets(log)}
                >
                  {t.trainingHistory.editSets}
                </Button>
              )}
              <Button
                variant={exercises.length > 0 ? 'ghost' : 'outline'}
                className="h-12 text-base font-bold md:h-12"
                onClick={() => onEdit(log)}
              >
                {exercises.length > 0 ? t.trainingHistory.editDetails : t.trainingHistory.editWorkout}
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
