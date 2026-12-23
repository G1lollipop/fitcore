'use client'

import type { TodayWorkoutInfo } from '@/app/actions/types'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/provider'
import { useGymUnit } from '@/components/units/units-context'
import { plannedIn } from '@/lib/units'
import { cn } from '@/lib/utils'

interface TodayPlanCardProps {
  info: NonNullable<TodayWorkoutInfo>
  /** Today's plan day already has a finished workout logged. */
  doneToday?: boolean
  /** Open the active plan's full week. */
  onExpand?: () => void
  /** Launch the full-screen training mode for today's workout. */
  onStartTraining?: () => void
  /** Another workout has to be finished first: says so in place of Start. */
  startBlocked?: boolean
  className?: string
}

type Exercise = NonNullable<TodayWorkoutInfo>['exercises'][number]

/** "3 × 8–10", or whichever half is known. */
function setsByReps({ sets, repsMin, repsMax }: Exercise): string {
  const reps =
    repsMin == null ? null : repsMax != null && repsMax !== repsMin ? `${repsMin}–${repsMax}` : `${repsMin}`
  return [sets, reps].filter((part) => part != null).join(' × ')
}

/**
 * Today's slice of the plan: one row on phones and tablets, the full exercise
 * list in the desktop side column. The heading opens the week; Start is its
 * sibling, because controls cannot be nested.
 */
export function TodayPlanCard({
  info,
  doneToday = false,
  onExpand,
  onStartTraining,
  startBlocked = false,
  className,
}: TodayPlanCardProps) {
  const t = useT()
  const gym = useGymUnit()
  const text = t.dashboard.todayPlan
  const isRest = info.todayDay?.isRestDay ?? false
  const { exercises } = info

  const title = isRest ? text.restTitle : info.todayDay?.name || text.trainToday
  const label = isRest ? text.today : doneToday ? text.done : text.next

  return (
    <section
      className={cn(
        'flex items-center gap-3 border-t-2 border-foreground lg:block lg:border-0',
        className
      )}
    >
      <button
        type="button"
        onClick={onExpand}
        className="flex min-h-15 min-w-0 flex-1 items-center gap-2 text-left lg:block lg:min-h-0 lg:w-full"
      >
        <span className="w-16 shrink-0 text-[13px] text-muted-foreground lg:hidden">{label}</span>
        <span className="min-w-0 flex-1">
          <span className="font-display block truncate text-base leading-tight font-bold lg:text-[2rem] lg:font-extrabold">
            {title}
          </span>
          <span className="block truncate text-[13px] text-muted-foreground lg:mt-1.5 lg:text-[15px] lg:whitespace-normal">
            {isRest ? (
              <span className="max-lg:hidden">{text.restCopy} </span>
            ) : (
              <>
                {text.exercisesN(exercises.length)}
                {' · '}
              </>
            )}
            <span className="underline decoration-border underline-offset-4">{text.viewWeek}</span>
          </span>
        </span>
      </button>

      {!isRest && exercises.length > 0 && (
        <ul className="mt-4 hidden border-b border-border lg:block">
          {exercises.map((exercise) => (
            <li
              key={exercise.id}
              className="grid grid-cols-[minmax(0,1fr)_auto_3.25rem] gap-3 border-t border-border py-2.5 text-[15px]"
            >
              <span>{exercise.exerciseName}</span>
              <span className="text-muted-foreground">{setsByReps(exercise)}</span>
              <span className="text-right text-muted-foreground">
                {exercise.weight ? `${plannedIn(exercise.weight, gym)} ${gym}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!isRest && startBlocked && (
        <p className="w-28 shrink-0 text-right text-[13px] leading-tight text-muted-foreground lg:mt-4 lg:w-auto lg:text-left lg:text-[15px]">
          {text.startBlocked}
        </p>
      )}
      {!isRest && !startBlocked && onStartTraining && (
        <Button
          variant={doneToday ? 'outline' : 'default'}
          onClick={onStartTraining}
          className="h-11 shrink-0 px-5 md:h-11 font-bold lg:mt-4 lg:h-12 lg:w-full"
        >
          <span className="lg:hidden">{doneToday ? text.again : text.start}</span>
          <span className="max-lg:hidden">{doneToday ? text.againLong : text.startLong}</span>
        </Button>
      )}
    </section>
  )
}
