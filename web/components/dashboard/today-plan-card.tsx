'use client'

import type { TodayWorkoutInfo, WorkoutLogItem } from '@/app/actions/types'
import { TrainingBlock, type ExerciseLine } from '@/components/dashboard/training-block'
import { Button } from '@/components/ui/button'
import { useGymUnit } from '@/components/units/units-context'
import { useT } from '@/lib/i18n/provider'
import type { NextWorkout } from '@/lib/plans/today-workout'
import type { PlanExercise } from '@/lib/plans/types'
import { plannedIn, type GymUnit } from '@/lib/units'
import { addDays, formatCalendarDate, formatDayLabel, getTodayDate } from '@/lib/utils/date'

interface TodayPlanCardProps {
  info: NonNullable<TodayWorkoutInfo>
  /** Today's plan day is trained: its workout, for the result. */
  done?: WorkoutLogItem
  /** The next day of the plan with a workout, for a rest day and once today's is done. */
  next?: NextWorkout | null
  /** The same workout earlier this week, when that is already known. */
  last?: { date: string; log: WorkoutLogItem } | null
  /** Open the active plan's full week. */
  onExpand?: () => void
  /** Launch the full-screen training mode for today's workout. */
  onStartTraining?: () => void
  /** Correct today's finished workout. */
  onEditDone?: (log: WorkoutLogItem) => void
}

/** "3 × 8–10", or whichever half is known. */
function setsByReps({ sets, reps_min: min, reps_max: max }: PlanExercise): string {
  const reps = min == null ? null : max != null && max !== min ? `${min}–${max}` : `${min}`
  return [sets, reps].filter((part) => part != null).join(' × ')
}

const linesOf = (exercises: PlanExercise[], gym: GymUnit): ExerciseLine[] =>
  exercises.map((exercise, i) => ({
    key: `${i}`,
    name: exercise.name,
    sets: setsByReps(exercise),
    weight: exercise.weight ? `${plannedIn(exercise.weight, gym)} ${gym}` : undefined,
  }))

/** Today's part of the plan: the workout, its result once it is done, or what comes after a rest day. */
export function TodayPlanCard({
  info,
  done,
  next,
  last,
  onExpand,
  onStartTraining,
  onEditDone,
}: TodayPlanCardProps) {
  const t = useT()
  const gym = useGymUnit()
  const text = t.dashboard.todayPlan
  const isRest = info.todayDay?.isRestDay ?? false

  const today = getTodayDate()
  const weekday =
    next && formatCalendarDate(addDays(today, next.inDays), t.common.locale, { weekday: 'long' })
  const nextLine = next && text.next(next.day.name, text.when(next.inDays, weekday!))
  const nextLines = next ? linesOf(next.day.exercises, gym) : []

  if (isRest) {
    return (
      <TrainingBlock
        title={text.restTitle}
        summary={() => nextLine ?? text.nothingNext}
        onWeek={onExpand}
        lines={nextLines}
        quiet
      />
    )
  }

  const title = info.todayDay?.name || text.trainToday
  // Nobody repeats the workout they just did, but a set may be wrong or missing.
  const onAction = done ? onEditDone && (() => onEditDone(done)) : onStartTraining
  const action = onAction && (
    <Button
      // Not the same button: a second tap on Start's place must not land in the other.
      key={done ? 'edit' : 'start'}
      variant={done ? 'outline' : 'default'}
      onClick={onAction}
      className="h-12 px-6 text-base font-bold md:h-12"
    >
      <span className="wide:hidden">{done ? text.edit : text.start}</span>
      <span className="max-wide:hidden">{done ? text.editLong : text.startLong}</span>
    </Button>
  )

  if (done) {
    return (
      <TrainingBlock
        title={title}
        summary={() => (
          <>
            <b className="text-foreground">{text.done}</b>
            {' · '}
            <span className="min-[360px]:hidden">
              {done.sets ? text.setsN(done.sets) : text.result(null, done.duration_minutes)}
            </span>
            <span className="max-[359px]:hidden">
              {text.result(done.sets, done.duration_minutes)}
            </span>
          </>
        )}
        onWeek={onExpand}
        action={action}
        lines={nextLines}
        linesTitle={nextLine ?? undefined}
        quiet
      />
    )
  }

  const lines = linesOf(
    info.exercises.map((exercise) => ({
      name: exercise.exerciseName,
      sets: exercise.sets,
      reps_min: exercise.repsMin,
      reps_max: exercise.repsMax,
      weight: exercise.weight,
    })),
    gym
  )
  const sets = info.exercises.reduce((sum, exercise) => sum + (exercise.sets ?? 0), 0)
  return (
    <TrainingBlock
      title={title}
      summary={(shown) =>
        // Names what is not in sight, unless none is: then the number alone says it.
        shown > 0 && shown < lines.length ? (
          text.shownOf(shown, lines.length)
        ) : (
          <>
            {text.exercisesN(lines.length)}
            {sets > 0 && <span className="max-[359px]:hidden"> · {text.setsN(sets)}</span>}
          </>
        )
      }
      onWeek={onExpand}
      action={action}
      lines={lines}
      footnote={
        last &&
        text.lastTime(
          formatDayLabel(last.date, t.common.locale),
          text.result(last.log.sets, last.log.duration_minutes)
        )
      }
    />
  )
}
