'use client'

import { useState } from 'react'
import { useT } from '@/lib/i18n/provider'
import { shownAmount, STRENGTH_DAYS, type StrengthLine, type StrengthPoint } from '@/lib/metrics/strength'
import { useGymUnit } from '@/components/units/units-context'
import { formatCalendarDate } from '@/lib/utils/date'

/** Lines shown before "Show all". */
const FIRST = 6

const shortDate = (date: string) =>
  formatCalendarDate(date, 'en-US', { month: 'short', day: 'numeric' })

/** The least a line's height stands for, as a share of its highest value. */
const MIN_RANGE = 0.2

/**
 * Where each point sits, in percent: time across, value upwards. The line is
 * centred in its range, which has a minimum so that a small step looks small.
 */
function place(points: StrengthPoint[]) {
  const time = points.map(({ date }) => Date.parse(date))
  const values = points.map(({ value }) => value)
  const start = Math.min(...time)
  const [low, high] = [Math.min(...values), Math.max(...values)]
  const span = Math.max(...time) - start || 1
  const range = Math.max(high - low, high * MIN_RANGE)
  return points.map(({ value }, i) => ({
    x: ((time[i]! - start) / span) * 100,
    y: 50 - ((value - (low + high) / 2) / range) * 100,
  }))
}

function Line({ points }: { points: StrengthPoint[] }) {
  const placed = place(points)
  const last = placed.at(-1)!
  return (
    <div aria-hidden className="w-[45%] shrink-0">
      <div className="relative mx-1 h-10">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible text-chart-1">
          <polyline
            points={placed.map(({ x, y }) => `${x},${y}`).join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute size-2.5 -translate-1/2 rounded-full bg-chart-1"
          style={{ left: `${last.x}%`, top: `${last.y}%` }}
        />
      </div>
      <p className="mt-1.5 flex justify-between text-xs text-muted-foreground">
        <span>{shortDate(points[0]!.date)}</span>
        <span>{shortDate(points.at(-1)!.date)}</span>
      </p>
    </div>
  )
}

/** How the heaviest set of each exercise moved, one small line per exercise. */
export function StrengthLines({ lines }: { lines: StrengthLine[] }) {
  const t = useT()
  const gym = useGymUnit()
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, FIRST)

  return (
    <section>
      <h3 className="font-display text-xl leading-tight font-bold md:text-2xl">{t.progress.strength}</h3>
      <p className="text-sm text-muted-foreground">
        {lines.length ? t.progress.strengthRule(STRENGTH_DAYS / 7) : t.progress.strengthEmpty}
      </p>
      {lines.length > 0 && (
        <ul className="mt-2">
          {shown.map(({ key, name, unit, points }) => {
            const amount = (value: number) => t.progress.amount(...shownAmount(value, unit, gym))
            const [first] = shownAmount(points[0]!.value, unit, gym)
            const [last] = shownAmount(points.at(-1)!.value, unit, gym)
            // The unit stays on the line of its number.
            const now = amount(points.at(-1)!.value).replace(' ', '\u00a0')
            return (
              <li key={key} className="flex items-center gap-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <h4 className="text-[15px] leading-snug font-bold wrap-anywhere">{name}</h4>
                  <p aria-hidden className="text-[15px]">
                    {first === last ? now : t.progress.change(first, now)}
                  </p>
                  <ol aria-label={name} className="sr-only">
                    {points.map(({ date, value }) => (
                      <li key={date}>
                        {formatCalendarDate(date, 'en-US', { month: 'long', day: 'numeric' })}:{' '}
                        {amount(value)}
                      </li>
                    ))}
                  </ol>
                </div>
                <Line points={points} />
              </li>
            )
          })}
        </ul>
      )}
      {shown.length < lines.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex h-11 items-center text-sm font-bold text-foreground underline-offset-4 hover:underline"
        >
          {t.progress.showAll(lines.length)}
        </button>
      )}
    </section>
  )
}
