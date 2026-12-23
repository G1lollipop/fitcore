'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { cn } from '@/lib/utils'
import { minutesOfDay } from '@/lib/utils/date'

export type DayEntry = { kind: 'food'; log: DietLogItem } | { kind: 'workout'; log: WorkoutLogItem }

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

/**
 * Food and workouts in one list, in the order of the day: Today, Record and the
 * "Today's meals" sheet all read from morning to evening.
 */
export function mergeEntries(foods: DietLogItem[], workouts: WorkoutLogItem[]): DayEntry[] {
  return [
    ...foods.map((log): DayEntry => ({ kind: 'food', log })),
    ...workouts.map((log): DayEntry => ({ kind: 'workout', log })),
  ].sort((a, b) => Date.parse(a.log.logged_at) - Date.parse(b.log.logged_at))
}

interface EntryRowProps {
  entry: DayEntry
  /** The AI estimated this and the user has not checked it yet. */
  marked?: boolean
  /** Adds the macros or the duration under the name. */
  detailed?: boolean
  /** On phones the time goes under the name, which then has the width of the row. */
  timeBelow?: boolean
  /** Just logged: it settles into its place once. Read when the row first appears. */
  settle?: boolean
  className?: string
  /** What a tap does, for screen readers. Default: edits the entry. */
  actionLabel?: string
  /** Set when a tap opens something under the row: whether it is open. */
  expanded?: boolean
  onEdit: (entry: DayEntry) => void
}

/**
 * One logged line: time, name, calories. The whole row is one button. An unchecked
 * estimate is marked on its number: yellow, a "~" and, for screen readers, words.
 */
export function EntryRow({
  entry,
  marked = false,
  detailed = false,
  timeBelow = false,
  settle = false,
  className,
  actionLabel,
  expanded,
  onEdit,
}: EntryRowProps) {
  const t = useT()
  // Off when done, or it would run again each time a hidden page is shown.
  const [settling, setSettling] = useState(settle)
  const { log } = entry
  const name = entry.kind === 'food' ? entry.log.food_name : entry.log.workout_name
  const time = (
    <time
      className={cn(
        'w-16 shrink-0 text-sm text-muted-foreground max-[359px]:w-15 max-[359px]:text-[13px]',
        timeBelow && 'max-md:row-start-2 max-md:w-auto max-md:whitespace-nowrap'
      )}
    >
      {clockLabel(minutesOfDay(log.logged_at))}
    </time>
  )

  if (log.pending) {
    return (
      <div className={cn('flex min-h-12.5 items-center gap-2 py-1', className)}>
        {time}
        <span className="line-clamp-2 min-w-0 flex-1 text-[17px] leading-snug text-muted-foreground wrap-anywhere">
          {name}
        </span>
        <span className="shrink-0 animate-pulse text-[13px] text-muted-foreground">
          {t.dashboard.overview.pending}
        </span>
      </div>
    )
  }

  const value = entry.kind === 'food' ? entry.log.calories : entry.log.calories_burned
  const detail =
    entry.kind === 'food'
      ? t.nutrition.macroLine(
          Math.round(entry.log.protein),
          Math.round(entry.log.carbs),
          Math.round(entry.log.fat)
        )
      : entry.log.duration_minutes > 0
        ? `${entry.log.duration_minutes} min`
        : null

  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={() => onEdit(entry)}
      onAnimationEnd={() => setSettling(false)}
      className={cn(
        // The text starts at the page margin; the tint reaches past it on both sides.
        '-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-secondary active:bg-accent active:opacity-100 active:duration-0',
        settling && 'animate-settle',
        detailed ? 'min-h-15' : 'min-h-12.5',
        className
      )}
    >
      <span className="sr-only">{actionLabel ?? t.nutrition.editAria(name)}: </span>
      {timeBelow ? (
        <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 max-[359px]:gap-x-2 md:items-center md:gap-x-2">
          <span className="contents md:row-span-2 md:block">{time}</span>
          <span className="text-[17px] leading-snug wrap-anywhere max-md:col-span-2 max-md:row-start-1">
            {name}
          </span>
          {detailed && detail && (
            <span className="text-sm text-muted-foreground md:col-start-2">{detail}</span>
          )}
        </span>
      ) : (
        <>
          {time}
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] leading-snug wrap-anywhere">{name}</span>
            {detailed && detail && (
              <span className="block text-sm text-muted-foreground">{detail}</span>
            )}
          </span>
        </>
      )}
      {entry.kind === 'workout' && (
        <span className="shrink-0 text-sm text-muted-foreground">
          {t.dashboard.overview.burned}
        </span>
      )}
      <span className="shrink-0 text-[17px] font-bold">
        {marked ? (
          <mark className="-mr-2 rounded-full bg-mark px-2.5 py-1 text-mark-foreground">
            <span aria-hidden>~</span>
            <span className="underline decoration-dotted underline-offset-4">{kcal(value)}</span>
            <span className="sr-only"> ({t.dashboard.overview.estimated})</span>
          </mark>
        ) : (
          kcal(value)
        )}
      </span>
      {expanded !== undefined && (
        <ChevronDown
          size={16}
          aria-hidden
          className={cn('shrink-0 text-muted-foreground', expanded && 'rotate-180')}
        />
      )}
    </button>
  )
}
