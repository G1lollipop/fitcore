'use client'

import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

interface DayBarProps {
  /** Everything eaten today, in the order of the day. */
  entries: { id: string; calories: number }[]
  /** Above 0: without a goal there is nothing to fill. */
  goal: number
  className?: string
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

/**
 * The day against its goal, one part for each entry. Past the goal the whole bar
 * stands for what was eaten, and a line marks where the goal was. A part moves to
 * its new width after a change; the words beside it are right at once.
 */
export function DayBar({ entries, goal, className }: DayBarProps) {
  const text = useT().dashboard.overview
  const total = entries.reduce((sum, entry) => sum + entry.calories, 0)
  const left = Math.round(goal - total)
  const over = left < 0
  const full = Math.max(goal, total)
  const share = (calories: number) => `${(calories / full) * 100}%`

  return (
    <div
      role="img"
      aria-label={text.chartAria(
        n(total),
        n(goal),
        over ? text.over(n(-left)) : text.left(n(left))
      )}
      className={cn('relative h-3.5 rounded-full bg-panel-track md:h-5', className)}
    >
      <div className="flex h-full overflow-hidden rounded-full">
        {entries
          .filter((entry) => entry.calories > 0)
          .map((entry) => (
            <span
              key={entry.id}
              data-entry={entry.id}
              style={{ width: share(entry.calories) }}
              // The line between two parts is the panel showing through.
              className="day-part h-full shrink-0 border-r-2 border-panel bg-chart-1"
            />
          ))}
      </div>
      {over && (
        <span
          data-testid="goal-line"
          style={{ left: share(goal) }}
          className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-foreground ring-2 ring-panel"
        />
      )}
    </div>
  )
}
