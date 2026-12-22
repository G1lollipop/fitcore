'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { cn } from '@/lib/utils'
import { minutesOfDay } from '@/lib/utils/date'

export type DayEntry =
  | { kind: 'food'; log: DietLogItem }
  | { kind: 'workout'; log: WorkoutLogItem }

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

/** Food and workouts in one list, newest first. */
export function mergeEntries(foods: DietLogItem[], workouts: WorkoutLogItem[]): DayEntry[] {
  return [
    ...foods.map((log): DayEntry => ({ kind: 'food', log })),
    ...workouts.map((log): DayEntry => ({ kind: 'workout', log })),
  ].sort((a, b) => Date.parse(b.log.logged_at) - Date.parse(a.log.logged_at))
}

interface EntryRowProps {
  entry: DayEntry
  /** The AI estimated this and the user has not checked it yet. */
  marked?: boolean
  /** Adds the macros or the duration under the name. */
  detailed?: boolean
  /** Just logged: it settles into its place once. Read when the row first appears. */
  settle?: boolean
  className?: string
  /** What a tap does, for screen readers. Default: edits the entry. */
  actionLabel?: string
  /** Set when a tap opens something under the row: whether it is open. */
  expanded?: boolean
  onEdit: (entry: DayEntry) => void
}

/** One logged line: time, name, calories. The whole row is one button. */
export function EntryRow({
  entry,
  marked = false,
  detailed = false,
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
    <time className="w-16 shrink-0 text-[13px] text-muted-foreground">
      {clockLabel(minutesOfDay(log.logged_at))}
    </time>
  )

  if (log.pending) {
    return (
      <div className={cn('flex min-h-11 items-center gap-2 border-t border-border', className)}>
        {time}
        <span className="min-w-0 flex-1 truncate text-[15px] text-muted-foreground">{name}</span>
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
        'flex w-full items-center gap-2 border-t border-border text-left transition-[background-color,box-shadow] hover:row-tint-secondary active:row-tint-accent active:opacity-100 active:duration-0',
        settling && 'animate-settle',
        detailed ? 'min-h-15' : 'min-h-11',
        className
      )}
    >
      <span className="sr-only">{actionLabel ?? t.nutrition.editAria(name)}: </span>
      {time}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[15px]', detailed && 'font-bold')}>{name}</span>
        {detailed && detail && (
          <span className="block truncate text-[13px] text-muted-foreground">{detail}</span>
        )}
      </span>
      {entry.kind === 'workout' && (
        <span className="shrink-0 text-[13px] text-muted-foreground">
          {t.dashboard.overview.burned}
        </span>
      )}
      <span className="shrink-0 text-base font-bold">
        {marked ? (
          <mark className="rounded-xs bg-mark px-1 py-0.5 text-mark-foreground">
            {kcal(value)}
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
