'use client'

import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { animate, useReducedMotion } from 'framer-motion'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { buildDayLine, clockLabel, type DayLineEntry } from '@/lib/metrics/day-line'
import { cn } from '@/lib/utils'

interface DayLineProps {
  entries: DayLineEntry[]
  goal: number
  /** The day is over: draw it to midnight and say "under" instead of "left". */
  closed?: boolean
  /** Move to new values after a change, instead of jumping. For a chart of one day. */
  moves?: boolean
  className?: string
}

/**
 * The gap to the goal (% of the plot) the callout needs to fit beside it. Late in
 * the day it sits under the goal's own label and needs more.
 */
const minGap = (nowX: number) => (nowX > 80 ? 60 : 36)

const n = (value: number) => Math.round(value).toLocaleString('en-US')

const MOVE_SECONDS = 0.45

/** `share` of the way from one state of the day to another; what is not in one counts as 0. */
function between(from: DayLineEntry[], to: DayLineEntry[], share: number): DayLineEntry[] {
  const before = new Map(from.map((e) => [e.id, e.calories]))
  const after = new Set(to.map((e) => e.id))
  return [
    ...to.map((e) => {
      const start = before.get(e.id) ?? 0
      return { ...e, calories: start + (e.calories - start) * share }
    }),
    ...from
      .filter((e) => !after.has(e.id))
      .map((e) => ({ ...e, calories: e.calories * (1 - share) })),
  ]
}

/**
 * The entries to draw: on the way from what the chart last showed to `entries`.
 * While the chart is hidden (phones put the Quick Log result in its place) it
 * waits, so the move is seen when the chart comes back.
 */
function useMovingEntries(entries: DayLineEntry[], moves: boolean) {
  const still = useReducedMotion() || !moves
  const boxRef = useRef<HTMLDivElement>(null)
  const drawnRef = useRef(entries)
  const [drawn, setDrawn] = useState(entries)
  const key = entries
    .map((e) => `${e.id} ${e.minutes} ${e.calories}`)
    .sort()
    .join()
  const headingFor = useRef(key)
  const running = useRef<{ stop: () => void } | null>(null)
  const [, lookAgain] = useReducer((count: number) => count + 1, 0)

  // After every render: coming back into view is not a change of `entries`.
  useLayoutEffect(() => {
    if (still || headingFor.current === key) return
    if (boxRef.current?.checkVisibility?.() === false) return
    headingFor.current = key
    running.current?.stop()
    const from = drawnRef.current
    running.current = animate(0, 1, {
      duration: MOVE_SECONDS,
      ease: 'easeOut',
      onUpdate: (share) => {
        drawnRef.current = share < 1 ? between(from, entries, share) : entries
        setDrawn(drawnRef.current)
      },
    })
  })
  // A wider window or a turned phone can show the chart without a render.
  useEffect(() => {
    const onResize = () => {
      if (headingFor.current !== key) lookAgain()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [key])
  useEffect(() => () => running.current?.stop(), [])

  return { boxRef, drawn: still ? entries : drawn }
}

/**
 * The day's calories as a line that steps up at each meal, under a dotted goal.
 * The vertical gap at "now" is what is left, or in red, what is over.
 *
 * The SVG stretches to its box; everything that must not stretch (dots, text)
 * is HTML placed at the same percentages.
 */
export function DayLine({ entries, goal, closed = false, moves = false, className }: DayLineProps) {
  const t = useT()
  const clipId = useId()
  const nowMinutes = useNowMinutes()
  const now = closed ? 24 * 60 : nowMinutes
  // The words say the new values at once; only the drawing takes its time.
  const result = buildDayLine(entries, goal, now)
  const { boxRef, drawn } = useMovingEntries(entries, moves)
  const line = drawn === entries ? result : buildDayLine(drawn, goal, now)
  const over = goal > 0 && result.left < 0
  const text = t.dashboard.overview
  const rest = over ? text.over(n(-result.left)) : (closed ? text.under : text.left)(n(result.left))

  // Room for the goal's label; a finished day also has its callout there.
  const margin = closed ? 'mr-21 md:mr-26' : 'mr-16 md:mr-20'

  const top = (y: number) => 100 - y
  const path =
    `M0 100` + line.steps.map((s) => `H${s.x}V${top(s.y)}`).join('') + `H${line.nowX}`

  // Always right of "now", where nothing is drawn yet: beside the gap when it is
  // tall enough, otherwise near the base. The right margin keeps room at midnight.
  const roomy = Math.abs(result.goalY - result.nowY) >= minGap(result.nowX)
  const callout: React.CSSProperties = {
    left: `calc(${line.nowX}% + 0.5rem)`,
    ...(roomy
      ? { bottom: `${(line.goalY + line.nowY) / 2}%`, transform: 'translateY(50%)' }
      : { bottom: '0.375rem' }),
  }

  return (
    <div
      ref={boxRef}
      role="img"
      aria-label={text.chartAria(n(result.total), n(goal), rest)}
      className={cn('flex flex-col', className)}
    >
      <div className={cn('relative h-26 short-phone:h-21 md:h-44', margin)}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          <clipPath id={clipId}>
            <rect x="-5" y="-10" width="110" height={top(line.goalY) + 10} />
          </clipPath>
          <path d={`${path}V100Z`} className="fill-secondary" />
          <path d="M0 100H100" className="stroke-border" vectorEffect="non-scaling-stroke" />
          <path
            d={path}
            fill="none"
            strokeWidth="3"
            strokeLinejoin="round"
            className="stroke-foreground"
            vectorEffect="non-scaling-stroke"
          />
          {over && (
            <path
              d={path}
              fill="none"
              strokeWidth="3"
              strokeLinejoin="round"
              clipPath={`url(#${clipId})`}
              className="stroke-destructive"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {goal > 0 && (
            <>
              <path
                d={`M0 ${top(line.goalY)}H100`}
                strokeWidth="1.5"
                strokeDasharray="2 5"
                className="stroke-foreground"
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={`M${line.nowX} ${top(line.nowY)}V${top(line.goalY)}`}
                strokeWidth="1.5"
                className={over ? 'stroke-destructive' : 'stroke-foreground'}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>

        {line.steps.map((s) => (
          <span
            key={s.id}
            style={{ left: `${s.x}%`, bottom: `${s.y}%` }}
            className={cn(
              'absolute size-[9px] -translate-x-1/2 translate-y-1/2 rounded-full',
              over && s.y > line.goalY ? 'bg-destructive' : 'bg-foreground'
            )}
          />
        ))}

        <p
          style={callout}
          className="absolute text-sm leading-tight whitespace-nowrap md:text-base"
        >
          {goal > 0 && (
            <span className={cn('block font-bold', over ? 'text-destructive' : 'text-foreground')}>
              {rest}
            </span>
          )}
          <span data-testid="calories-eaten" className="block text-xs text-muted-foreground md:text-sm">
            {text.eaten(n(result.total))}
          </span>
        </p>

        {goal > 0 && (
          <span
            style={{ bottom: `${line.goalY}%` }}
            className="absolute left-full translate-y-1/2 pl-2 text-xs font-bold text-foreground md:text-sm"
          >
            {n(goal)}
          </span>
        )}
      </div>

      <div className={cn('relative mt-1.5 h-4 text-xs text-muted-foreground', margin)}>
        {line.ticks.map(({ minutes, x }) => (
          <span
            key={minutes}
            style={{ left: `${x}%` }}
            className={cn(
              'absolute whitespace-nowrap',
              x > 2 && '-translate-x-1/2',
              // The narrower plot has no room for it on the smallest phones.
              closed && 'max-[359px]:nth-2:hidden'
            )}
          >
            {clockLabel(minutes)}
          </span>
        ))}
      </div>
    </div>
  )
}
