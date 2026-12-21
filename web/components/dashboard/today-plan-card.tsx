'use client'

import { Check, ChevronRight, Coffee, Dumbbell, Play } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import type { TodayWorkoutInfo } from '@/app/actions/types'
import { cn } from '@/lib/utils'

interface TodayPlanCardProps {
  info: TodayWorkoutInfo
  /** Today's plan day already has a finished workout logged. */
  doneToday?: boolean
  userId?: string
  /** Kept for API compatibility; workout logging now happens inside the full-week detail sheet. */
  onLogged?: () => void
  /** Expand the active plan into the full-week detail sheet. */
  onExpand?: () => void
  /** Launch the full-screen training mode for today's workout. */
  onStartTraining?: () => void
  /** Start the create-a-plan flow when there's no active plan. */
  onCreate?: () => void
  className?: string
}

const VISIBLE_EXERCISE_COUNT = 4

/**
 * "Today's plan" card for the home tab.
 *
 * Surfaces the daily slice of the active plan as a compact card with a
 * glanceable exercise list. Tapping anywhere expands the full week;
 * per-exercise logging lives inside that detail sheet so the home tab stays
 * single-screen on mobile.
 */
export function TodayPlanCard({
  info,
  doneToday = false,
  userId: _userId,
  onLogged: _onLogged,
  onExpand,
  onStartTraining,
  onCreate,
  className,
}: TodayPlanCardProps) {
  const t = useT()
  const exercises = info?.exercises ?? []
  const isRest = info?.todayDay?.isRestDay ?? false

  // ── No active plan ──────────────────────────────────────────────────────
  if (!info) {
    return (
      <Shell className={className}>
        <button
          type="button"
          onClick={onCreate}
          className="-m-1.5 flex min-h-11 w-[calc(100%+0.75rem)] items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-secondary/60"
        >
          <Badge tone="muted">
            <Dumbbell size={14} />
          </Badge>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">{t.dashboard.todayPlan.noPlanTitle}</p>
            <p className="truncate text-xs text-muted-foreground">{t.dashboard.todayPlan.noPlanCta}</p>
          </div>
          <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
        </button>
      </Shell>
    )
  }

  // ── Rest day ────────────────────────────────────────────────────────────
  if (isRest) {
    return (
      <Shell className={className}>
        <button
          type="button"
          onClick={onExpand}
          className="-m-1.5 flex min-h-11 w-[calc(100%+0.75rem)] items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-secondary/60"
        >
          <Badge tone="accent">
            <Coffee size={14} />
          </Badge>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <span className="shrink-0">{t.dashboard.todayPlan.restTitle}</span>
              {info.plan?.name && (
                <span className="truncate text-xs font-normal text-muted-foreground">
                  · {info.plan.name}
                </span>
              )}
            </p>
            <p className="truncate text-xs text-muted-foreground">{t.dashboard.todayPlan.restCopy}</p>
          </div>
          <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
        </button>
      </Shell>
    )
  }

  // ── Workout day ─────────────────────────────────────────────────────────
  const dayName = info.todayDay?.name || t.dashboard.todayPlan.trainToday
  const visibleExercises = exercises.slice(0, VISIBLE_EXERCISE_COUNT)
  const overflowCount = Math.max(0, exercises.length - VISIBLE_EXERCISE_COUNT)

  return (
    <Shell className={className}>
      <button
        type="button"
        onClick={onExpand}
        className="-m-1.5 flex w-[calc(100%+0.75rem)] flex-1 items-start gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-secondary/60"
      >
        <Badge tone="primary">
          <Dumbbell size={14} />
        </Badge>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">
              <span className="truncate">{dayName}</span>
              <span className="shrink-0 text-xs font-normal text-muted-foreground">
                · {t.dashboard.todayPlan.exercisesN(exercises.length)}
              </span>
            </p>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-muted-foreground">
              {t.dashboard.todayPlan.viewWeek}
              <ChevronRight size={14} />
            </span>
          </div>

          {exercises.length > 0 && (
            <ul className="mt-2 space-y-1 short-phone:hidden">
              {visibleExercises.map((exercise) => (
                <li key={exercise.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-muted-foreground">
                    {exercise.exerciseName}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {exercise.sets != null && `${exercise.sets}×`}
                    {exercise.repsMin != null &&
                      `${exercise.repsMin}${exercise.repsMax != null && exercise.repsMax !== exercise.repsMin ? `-${exercise.repsMax}` : ''}`}
                  </span>
                </li>
              ))}
              {overflowCount > 0 && (
                <li className="text-xs font-medium text-primary">
                  {t.dashboard.todayPlan.moreExercises(overflowCount)}
                </li>
              )}
            </ul>
          )}

        </div>
      </button>

      {/* A sibling of the card button, not a child: nested controls are invalid
          HTML and screen readers skip the inner one. */}
      {onStartTraining && (
        <button
          type="button"
          onClick={onStartTraining}
          className={cn(
            'mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors',
            doneToday
              ? 'border border-primary/40 bg-primary/10 text-primary hover:bg-primary/15'
              : 'bg-primary text-primary-foreground hover:bg-primary/90'
          )}
        >
          {doneToday ? (
            <>
              <Check size={16} />
              Done today · Train again
            </>
          ) : (
            <>
              <Play size={16} />
              Start Training
            </>
          )}
        </button>
      )}
    </Shell>
  )
}

function Shell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <section
      className={cn(
        'glass glass-highlight relative flex flex-col justify-center overflow-hidden rounded-2xl p-3.5 md:p-5',
        className
      )}
    >
      {children}
    </section>
  )
}

function Badge({ tone, children }: { tone: 'primary' | 'accent' | 'muted'; children: React.ReactNode }) {
  const toneClass =
    tone === 'primary'
      ? 'bg-primary/15 text-primary'
      : tone === 'accent'
        ? 'bg-accent/20 text-foreground'
        : 'bg-secondary text-muted-foreground'
  return (
    <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-xl', toneClass)}>
      {children}
    </span>
  )
}
