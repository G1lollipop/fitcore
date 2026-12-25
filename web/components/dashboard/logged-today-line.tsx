'use client'

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { LogHeading } from '@/components/dashboard/today-headline'
import { useMealPhoto } from '@/components/log-form/meal-photo-context'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { cn } from '@/lib/utils'
import { minutesOfDay } from '@/lib/utils/date'

/**
 * On phones, everything logged today in one line; a tap opens the day in Record, where
 * each entry can be corrected or deleted. A photo that is being read takes its place, so
 * that nothing above it moves.
 */
export function LoggedTodayLine({
  entries,
  onOpen,
  className,
}: {
  /** In the order of the day, and at least one. */
  entries: DayEntry[]
  onOpen: () => void
  className?: string
}) {
  const text = useT().dashboard.overview
  const { inProgress } = useMealPhoto()
  // "Looks right" was just here: a second tap on it must not open Record. Only as the line
  // comes; the page shown again after Record would start the animation anew.
  const [arriving, setArriving] = useState(true)
  if (inProgress.length > 0) {
    if (!arriving) setArriving(true)
    return null
  }

  const last = entries.at(-1)!
  const name = last.kind === 'food' ? last.log.food_name : last.log.workout_name
  return (
    <button
      type="button"
      onClick={onOpen}
      onAnimationEnd={() => setArriving(false)}
      className={cn(
        '-mx-2 flex min-h-14 shrink-0 items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-secondary active:bg-accent active:opacity-100 active:duration-0 md:hidden',
        arriving && 'animate-arrive',
        className
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="font-display block text-lg leading-tight font-bold">
          {text.loggedN(entries.length)}
          <span className="sr-only">. </span>
        </span>
        <span className="flex text-sm text-muted-foreground">
          <span className="truncate">{text.last(name)}</span>
          <span className="shrink-0">, {clockLabel(minutesOfDay(last.log.logged_at))}</span>
        </span>
        <span className="sr-only">. {text.openRecord}</span>
      </span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-muted-foreground" />
    </button>
  )
}

/** Before the first entry. On phones a photo that is being read takes its place too. */
export function EmptyDayHeading({ title, className }: { title: string; className?: string }) {
  const { inProgress } = useMealPhoto()
  return (
    <LogHeading title={title} className={cn(inProgress.length > 0 && 'max-md:hidden', className)} />
  )
}
