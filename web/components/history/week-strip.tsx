'use client'

import type { WeekDay } from '@/lib/metrics/week'
import { cn } from '@/lib/utils'
import { formatCalendarDate } from '@/lib/utils/date'

interface WeekStripProps {
  week: WeekDay[]
  /** The week could not be read, so its days are not known to be empty. */
  unread?: boolean
  goal: number
  selected: string
  onSelect: (date: string) => void
  className?: string
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

const dayLabel = (day: WeekDay, unread?: boolean) => {
  const date = formatCalendarDate(day.date, 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  if (unread) return date
  const workouts = day.workouts ? `, ${day.workouts} ${day.workouts === 1 ? 'workout' : 'workouts'}` : ''
  return `${date}: ${n(day.calories)} kcal${workouts}`
}

/** Shared scale: the goal, or the highest day if that is more. */
const scaleOf = (week: WeekDay[], goal: number) => Math.max(goal, ...week.map((d) => d.calories), 1)

const barColor = (active: boolean) => (active ? 'bg-chart-1' : 'bg-chart-2')

/** The last seven days side by side; tap one to open it. */
export function WeekStrip({ week, unread, goal, selected, onSelect, className }: WeekStripProps) {
  const top = scaleOf(week, goal)
  return (
    <ol className={cn('grid grid-cols-7', className)}>
      {week.map((day) => {
        const active = day.date === selected
        return (
          <li key={day.date}>
            <button
              type="button"
              onClick={() => onSelect(day.date)}
              aria-label={dayLabel(day, unread)}
              aria-current={active ? 'date' : undefined}
              className={cn(
                'flex w-full flex-col items-center border-b-[3px] pb-1 text-xs transition-colors',
                active
                  ? 'border-foreground font-bold text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <span className="flex h-7 w-6 items-end border-b border-border short-phone:h-5 md:h-10 md:w-8">
                <span
                  className={cn('w-full rounded-t-[5px]', barColor(active))}
                  style={{ height: `${(day.calories / top) * 100}%`, minHeight: day.calories > 0 ? 2 : 0 }}
                />
              </span>
              <span className="mt-1">{formatCalendarDate(day.date, 'en-US', { weekday: 'short' })}</span>
              <span className="text-[13px] leading-tight">{Number(day.date.slice(-2))}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** The same week as a list, for the side column on wide screens. */
export function WeekList({ week, unread, goal, selected, onSelect, className }: WeekStripProps) {
  const top = scaleOf(week, goal)
  return (
    <ol className={className}>
      {week.map((day) => {
        const active = day.date === selected
        return (
          <li key={day.date}>
            <button
              type="button"
              onClick={() => onSelect(day.date)}
              aria-label={dayLabel(day, unread)}
              aria-current={active ? 'date' : undefined}
              className={cn(
                'flex h-11 w-full items-center gap-3 border-t border-border text-left text-[15px] transition-colors hover:bg-secondary/60',
                active ? 'font-bold text-foreground' : 'text-muted-foreground'
              )}
            >
              <span className="w-14 shrink-0">
                {formatCalendarDate(day.date, 'en-US', { weekday: 'short' })} {Number(day.date.slice(-2))}
              </span>
              <span className="h-3 min-w-0 flex-1">
                <span
                  className={cn('block h-full rounded-sm', barColor(active))}
                  style={{ width: `${(day.calories / top) * 100}%`, minWidth: day.calories > 0 ? 2 : 0 }}
                />
              </span>
              <span className="w-12 shrink-0 text-right">{day.logged ? n(day.calories) : unread ? '' : '–'}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
