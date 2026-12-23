'use client'

import { useState, type ReactNode } from 'react'
import type { TodayStats, UserGoals } from '@/app/actions/types'
import { DayBar } from '@/components/dashboard/day-bar'
import { NutritionTargetsDialog } from '@/components/dashboard/nutrition-targets-dialog'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

interface DayPanelProps {
  /** `null`: could not be read. Then the panel only holds the log bar and the way to the targets. */
  today: TodayStats | null
  /** `null`: could not be read. Then it says what was eaten, not what is left. */
  goals: UserGoals | null
  /** Refresh goals after the user edits nutrition targets. */
  onTargetsSaved?: () => void
  /** Something above needs the room: small phones may then leave the macros out. */
  compact?: boolean
  /** The log bar. */
  children: ReactNode
  className?: string
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

/**
 * Where the day stands, and where the next entry is written: one surface under the
 * thumb on phones, at the side on wide screens.
 *
 * On phones it takes the room the day's list does not need, so a day with few
 * entries has a larger number instead of a gap. The log bar stays where it is.
 */
export function DayPanel({
  today,
  goals,
  onTargetsSaved,
  compact = false,
  children,
  className,
}: DayPanelProps) {
  const t = useT()
  const text = t.dashboard.panel
  const [targetsOpen, setTargetsOpen] = useState(false)

  const goal = goals?.target_calories ?? 0
  const eaten = today?.total_calories ?? 0
  const left = Math.round(goal - eaten)
  const [amount, unit] =
    goal <= 0
      ? [eaten, text.eaten]
      : eaten === 0
        ? [goal, text.forToday]
        : left < 0
          ? [-left, text.over]
          : [left, text.left]

  const targets = (
    <button
      type="button"
      onClick={() => setTargetsOpen(true)}
      // 44px tall target that takes only a line of layout.
      className="-my-3 flex h-11 items-center rounded-lg text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
    >
      <span className="underline decoration-current/50 underline-offset-4">
        {goal > 0 && eaten > 0 ? (
          <>
            {text.goal(n(goal))}
            <span className="sr-only">, {t.dashboard.targets.edit}</span>
          </>
        ) : (
          t.dashboard.targets.edit
        )}
      </span>
    </button>
  )

  return (
    <section
      aria-label={text.title}
      className={cn(
        'max-md:-mx-4 max-md:-mb-3 max-md:flex max-md:shrink-0',
        today && 'max-md:grow',
        className
      )}
    >
      <div
        className={cn(
          'on-panel flex min-w-0 flex-1 flex-col gap-3 rounded-t-[2rem] bg-panel px-4 pt-4 short-phone:gap-2 short-phone:pt-3',
          'md:gap-6 md:rounded-[2rem] md:p-8 lg:sticky lg:top-20 lg:min-h-[calc(100dvh-7.5rem)] lg:justify-center xl:p-10'
        )}
      >
        {today ? (
          <div
            className={cn(
              'day-total max-md:min-h-37 max-md:flex-1',
              compact ? 'short-phone:min-h-20' : 'short-phone:min-h-31'
            )}
          >
            <div className="flex h-full flex-col justify-center gap-2.5 short-phone:gap-1.5 roomy:gap-5 md:gap-6">
              <div
                className={cn(
                  'relative flex items-end justify-between gap-3',
                  // The longest words, on the narrowest phones.
                  eaten === 0 && 'max-[359px]:flex-wrap max-[359px]:gap-y-1'
                )}
              >
                <p className="min-w-0 text-xl leading-tight font-semibold whitespace-nowrap max-[359px]:text-lg roomy:text-2xl md:text-3xl">
                  <span className="day-number font-bold proportional-nums roomy:block md:block">
                    {n(amount)}
                  </span>{' '}
                  {unit}
                </p>
                <div
                  className={cn(
                    'right-0 bottom-0 ml-auto flex shrink-0 flex-col items-end gap-1 pb-0.5 text-sm text-muted-foreground roomy:absolute md:absolute md:pb-1',
                    eaten === 0 &&
                      'max-[359px]:flex-row max-[359px]:items-baseline max-[359px]:gap-3'
                  )}
                >
                  {goal > 0 && (
                    <span data-testid="calories-eaten">{t.dashboard.overview.eaten(n(eaten))}</span>
                  )}
                  {targets}
                </div>
              </div>

              {goal > 0 && <DayBar entries={today.diet_logs} goal={goal} />}

              <dl className="flex justify-between gap-2 tight:hidden">
                {(
                  [
                    [t.nutrition.rings.protein, today.total_protein, goals?.target_protein],
                    [t.nutrition.rings.carbs, today.total_carbs, goals?.target_carbs],
                    [t.nutrition.rings.fat, today.total_fat, goals?.target_fat],
                  ] as const
                ).map(([label, value, target]) => (
                  <div
                    key={label}
                    className="text-sm text-muted-foreground max-[359px]:text-[13px] md:text-base"
                  >
                    <dt>{label}</dt>
                    <dd className="whitespace-nowrap">
                      <b className="text-[17px] text-foreground max-[359px]:text-[15px] md:text-xl">
                        {n(value)}
                      </b>{' '}
                      {target ? text.ofGrams(n(target)) : 'g'}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">{targets}</div>
        )}

        {children}
      </div>

      <NutritionTargetsDialog
        open={targetsOpen}
        onOpenChange={setTargetsOpen}
        onSaved={onTargetsSaved}
      />
    </section>
  )
}
