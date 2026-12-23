'use client'

import { Dumbbell } from 'lucide-react'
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

/** A day with a workout, whatever was eaten on it. The button's label says it in words. */
const Trained = ({ className }: { className?: string }) => (
  <Dumbbell data-testid="trained" size={15} aria-hidden className={cn('shrink-0', className)} />
)

/** The last seven days side by side; tap one to open it. */
export function WeekStrip({ week, unread, goal, selected, onSelect, className }: WeekStripProps) {
  const top = scaleOf(week, goal)
  const anyWorkout = week.some((day) => day.workouts > 0)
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
                'flex w-full flex-col items-center rounded-2xl py-1 text-xs transition-colors',
                active
                  ? 'bg-secondary font-bold text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span className="flex h-7 w-6 items-end short-phone:h-5 md:h-10 md:w-8">
                <span
                  className={cn('w-full rounded-t-[5px]', barColor(active))}
                  style={{ height: `${(day.calories / top) * 100}%`, minHeight: day.calories > 0 ? 2 : 0 }}
                />
              </span>
              <span className="mt-1">{formatCalendarDate(day.date, 'en-US', { weekday: 'short' })}</span>
              <span className="text-[13px] leading-tight">{Number(day.date.slice(-2))}</span>
              {/* Under the date: beside it, the two together look off centre. */}
              {anyWorkout && (
                <span className="h-3 md:h-4">
                  {day.workouts > 0 && <Trained className="size-3 md:size-4" />}
                </span>
              )}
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
                '-mx-3 flex h-12 w-[calc(100%+1.5rem)] items-center gap-3 rounded-2xl px-3 text-left text-[15px] transition-colors hover:bg-secondary/60',
                active ? 'bg-secondary font-bold text-foreground' : 'text-muted-foreground'
              )}
            >
              <span className="w-14 shrink-0">
                {formatCalendarDate(day.date, 'en-US', { weekday: 'short' })} {Number(day.date.slice(-2))}
              </span>
              <span className="h-3 min-w-0 flex-1">
                <span
                  className={cn('block h-full rounded-full', barColor(active))}
                  style={{ width: `${(day.calories / top) * 100}%`, minWidth: day.calories > 0 ? 2 : 0 }}
                />
              </span>
              <span className="w-4 shrink-0">{day.workouts > 0 && <Trained />}</span>
              <span className="w-12 shrink-0 text-right">{day.logged ? n(day.calories) : unread ? '' : '–'}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
