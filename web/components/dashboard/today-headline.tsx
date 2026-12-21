'use client'

import { useState } from 'react'
import { NutritionTargetsDialog } from '@/components/dashboard/nutrition-targets-dialog'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { dayHeadline, type DayHeadlineInput } from '@/lib/metrics/day-headline'
import { cn } from '@/lib/utils'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'

interface TodayHeadlineProps extends Omit<DayHeadlineInput, 'nowMinutes'> {
  /** Shown instead of the day's sentence, e.g. right after a Quick Log. */
  override?: string
  /** Refresh goals after the user edits nutrition targets. */
  onTargetsSaved?: () => void
  className?: string
}

/** The date and the one sentence that says where the day stands. */
export function TodayHeadline({ override, onTargetsSaved, className, ...day }: TodayHeadlineProps) {
  const t = useT()
  const nowMinutes = useNowMinutes()
  const [targetsOpen, setTargetsOpen] = useState(false)

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <p className="truncate font-semibold text-foreground">
          {formatCalendarDate(getTodayDate(), t.common.locale, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </p>
        {/* 44px tall target that takes only a line of layout. */}
        <button
          type="button"
          onClick={() => setTargetsOpen(true)}
          className="-my-2.5 h-11 shrink-0 font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
        >
          {t.dashboard.targets.edit}
        </button>
      </div>
      <h1
        className={cn(
          'font-display mt-1.5 max-w-[17em] text-[1.9rem] leading-[1.08] font-extrabold text-balance text-foreground',
          'short-phone:mt-0.5 short-phone:text-[1.6rem] max-[359px]:text-[1.6rem] md:mt-2 md:text-[2.75rem]'
        )}
      >
        {override ?? dayHeadline({ ...day, nowMinutes })}
      </h1>

      <NutritionTargetsDialog
        open={targetsOpen}
        onOpenChange={setTargetsOpen}
        onSaved={onTargetsSaved}
      />
    </div>
  )
}
