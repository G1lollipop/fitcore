'use client'

import { ChevronUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { dayVerdict, type DayHeadlineInput } from '@/lib/metrics/day-headline'
import { cn } from '@/lib/utils'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'

interface TodayHeadlineProps extends Omit<DayHeadlineInput, 'nowMinutes'> {
  className?: string
}

/** The date and, beside it, how the day is going. The numbers are in the panel. */
export function TodayHeadline({ className, ...day }: TodayHeadlineProps) {
  const t = useT()
  const nowMinutes = useNowMinutes()
  const verdict = dayVerdict({ ...day, nowMinutes })
  return (
    <div className={cn('flex min-h-8 flex-wrap items-baseline gap-x-2.5', className)}>
      <h1 className="text-[15px] font-semibold md:text-lg">
        {formatCalendarDate(getTodayDate(), t.common.locale, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        })}
      </h1>
      {verdict && <p className="text-[15px] text-muted-foreground md:text-lg">{verdict}</p>}
    </div>
  )
}

interface LogHeadingProps {
  title: string
  /** Entries above the ones in sight, and the way to them. */
  earlier?: { count: number; onShow: () => void }
  /** At the end of the line: the way to the meals. */
  children?: ReactNode
  className?: string
}

/** Over what is logged today: the same rank as the workout's name. */
export function LogHeading({ title, earlier, children, className }: LogHeadingProps) {
  const t = useT()
  return (
    <div className={cn('flex min-h-11 shrink-0 items-center gap-3', className)}>
      <h2 className="font-display min-w-0 text-xl leading-tight font-bold text-balance max-[359px]:text-[17px] md:text-2xl">
        {title}
      </h2>
      {earlier && earlier.count > 0 && (
        <button
          type="button"
          onClick={earlier.onShow}
          className="flex h-11 shrink-0 items-center gap-0.5 rounded-lg text-sm text-muted-foreground transition-colors hover:text-foreground md:hidden"
        >
          <ChevronUp size={15} aria-hidden />
          {t.dashboard.overview.earlier(earlier.count)}
        </button>
      )}
      <div className="ml-auto shrink-0">{children}</div>
    </div>
  )
}
