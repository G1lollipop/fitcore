'use client'

import type { ReactNode } from 'react'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { dayVerdict, type DayHeadlineInput } from '@/lib/metrics/day-headline'
import { cn } from '@/lib/utils'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'

interface TodayHeadlineProps extends Omit<DayHeadlineInput, 'nowMinutes'> {
  className?: string
}

/** Today's date, in as many words as there is room for, and how the day is going. */
function useHeadline(day: Omit<DayHeadlineInput, 'nowMinutes'>, month: 'long' | 'short') {
  const t = useT()
  const nowMinutes = useNowMinutes()
  return {
    date: formatCalendarDate(getTodayDate(), t.common.locale, {
      weekday: 'long',
      month,
      day: 'numeric',
    }),
    verdict: dayVerdict({ ...day, nowMinutes }),
  }
}

/** On phones the date is the title of the page, in the top bar. */
export function TodayTitle(day: Omit<TodayHeadlineProps, 'className'>) {
  const { date, verdict } = useHeadline(day, 'short')
  return (
    <div className="flex items-baseline gap-x-2">
      <h1 className="font-display min-w-0 truncate text-xl font-bold max-[359px]:text-lg">{date}</h1>
      {/* With large text it goes before the date does. */}
      {verdict && <p className="min-w-0 shrink-[999] truncate text-[15px] text-muted-foreground">{verdict}</p>}
    </div>
  )
}

/** From `md`: the date and, beside it, how the day is going. The numbers are in the panel. */
export function TodayHeadline({ className, ...day }: TodayHeadlineProps) {
  const { date, verdict } = useHeadline(day, 'long')
  return (
    <div className={cn('flex min-h-8 flex-wrap items-baseline gap-x-2.5', className)}>
      <h1 className="text-lg font-semibold">{date}</h1>
      {verdict && <p className="text-lg text-muted-foreground">{verdict}</p>}
    </div>
  )
}

interface LogHeadingProps {
  title: string
  /** At the end of the line: the way to the meals. */
  children?: ReactNode
  className?: string
}

/** Over what is logged today: the same rank as the workout's name. */
export function LogHeading({ title, children, className }: LogHeadingProps) {
  return (
    <div className={cn('flex min-h-11 shrink-0 items-center gap-3', className)}>
      <h2 className="font-display min-w-0 text-xl leading-tight font-bold text-balance max-[359px]:text-[17px] md:text-2xl">
        {title}
      </h2>
      <div className="ml-auto shrink-0">{children}</div>
    </div>
  )
}
