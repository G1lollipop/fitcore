'use client'

import type { ReactNode } from 'react'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { dayHeadline, dayVerdict, type DayHeadlineInput } from '@/lib/metrics/day-headline'
import { cn } from '@/lib/utils'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'

interface TodayHeadlineProps extends Omit<DayHeadlineInput, 'nowMinutes'> {
  /** Takes the place of the date: the day could not be read. */
  problem?: string
  /** Right after a log: what to do with the result. It takes the date's place, too. */
  result?: string
  /** At the end of the line, e.g. the way to the meals. */
  children?: ReactNode
  className?: string
}

/**
 * The date and, beside it, how the day is going. The numbers are in the panel. A day
 * with nothing to show says so in a sentence instead.
 */
export function TodayHeadline({
  problem,
  result,
  children,
  className,
  ...day
}: TodayHeadlineProps) {
  const t = useT()
  const nowMinutes = useNowMinutes()
  const date = formatCalendarDate(getTodayDate(), t.common.locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
  const sentence =
    problem ?? (!result && day.entryCount === 0 ? dayHeadline({ ...day, nowMinutes }) : null)

  if (sentence) {
    return (
      <div className={className}>
        <p className="text-sm font-semibold text-muted-foreground">{date}</p>
        <h1 className="font-display mt-1 max-w-[17em] text-[1.75rem] leading-[1.12] font-bold text-balance short-phone:text-2xl md:text-[2.25rem]">
          {sentence}
        </h1>
      </div>
    )
  }

  const verdict = result ? null : dayVerdict({ ...day, nowMinutes })
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-2', className)}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
        <h1 className="font-display text-xl leading-tight font-bold text-balance md:text-[1.75rem]">
          {result ?? date}
        </h1>
        {verdict && <p className="text-[15px] text-muted-foreground md:text-lg">{verdict}</p>}
      </div>
      {children}
    </div>
  )
}
