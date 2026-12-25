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
  /** Something above needs the room: phones then leave the macros out, and where the page
   *  is lowest all but the log bar. */
  compact?: boolean
  /** On phones, all but the log bar gives way. */
  barOnly?: boolean
  /** The log bar. */
  children: ReactNode
  className?: string
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

/**
 * Where the day stands, and where the next entry is written: one surface under the
 * thumb on phones, at the side on wide screens. It has the same size all day.
 */
export function DayPanel({
  today,
  goals,
  onTargetsSaved,
  compact = false,
  barOnly = false,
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
        'shrink-0 max-md:-mx-4 max-md:-mb-3',
        // Where the page is higher than the phone it stays whole above the tab bar, and the
        // page scrolls behind it. Only the log bar staying would cover the numbers.
        'max-md:sticky max-md:bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] max-md:z-20 sideways:static!',
        className
      )}
    >
      <div
        className={cn(
          'on-panel flex flex-col gap-3 rounded-t-[1.75rem] bg-panel px-4 pt-4 short-phone:gap-2 short-phone:pt-3',
          compact && 'max-md:gap-0 max-md:pt-2 short-phone:gap-0 short-phone:pt-2',
          'md:gap-6 md:rounded-[2rem] md:p-8 wide:sticky wide:top-20'
        )}
      >
        {today ? (
          <div className={cn(compact && 'not-on-low-page', barOnly && 'max-md:hidden')}>
            {/* The space below goes with it. */}
            <div className={cn('@container', compact && 'max-md:pb-1.5')}>
              <div
                className={cn(
                  'flex flex-col gap-2.5 short-phone:gap-1.5 md:gap-5',
                  compact && 'max-md:gap-1 short-phone:gap-1'
                )}
              >
                <div className="relative flex items-end justify-between gap-x-3 gap-y-1 max-md:flex-wrap">
                  <p
                    className={cn(
                      'min-w-0 text-xl leading-tight font-semibold whitespace-nowrap md:text-2xl',
                      eaten > 0
                        ? 'max-[359px]:text-lg'
                        : goal >= 10_000
                          ? 'max-md:@max-[22.3125rem]:text-base'
                          : 'max-md:@max-[21.375rem]:text-base'
                    )}
                  >
                    <span className="day-number font-bold proportional-nums md:block">
                      {n(amount)}
                    </span>{' '}
                    <span
                      className={cn(
                        // The longest words take two lines beside the number where the phone is
                        // narrow for the size of its text, which only a container query knows.
                        eaten === 0 &&
                          'max-md:@max-[20.4375rem]:inline-block max-md:@max-[20.4375rem]:w-[4.6em] max-md:@max-[20.4375rem]:whitespace-normal'
                      )}
                    >
                      {unit}
                    </span>
                  </p>
                  <div className="right-0 bottom-0 ml-auto flex shrink-0 flex-col items-end gap-1 pb-0.5 text-sm text-muted-foreground md:absolute md:pb-1">
                    {goal > 0 && (
                      <span
                        data-testid="calories-eaten"
                        // Said by the words beside the number too, and the first to give way.
                        className={cn(eaten === 0 && 'max-md:@max-[18rem]:hidden')}
                      >
                        {t.dashboard.overview.eaten(n(eaten))}
                      </span>
                    )}
                    {targets}
                  </div>
                </div>

                {goal > 0 && <DayBar entries={today.diet_logs} goal={goal} />}
              </div>
              <div className={cn('not-on-low-page', compact && 'max-md:hidden')}>
                <dl className="flex justify-between gap-2 pt-2.5 short-phone:pt-1.5 md:pt-5">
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
