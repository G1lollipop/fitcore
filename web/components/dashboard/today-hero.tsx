'use client'

import { motion, useMotionValue, useTransform, animate } from 'framer-motion'
import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n/provider'
import { formatCalendarDate, getTodayDate } from '@/lib/utils/date'
import { DEFAULT_NUTRITION_GOALS } from '@/lib/metrics/goals'

interface TodayHeroProps {
  kcalIntake?: number
  kcalGoal?: number
}

const RADIUS = 56
const STROKE = 10
const SVG_SIZE = 132
const CENTER = SVG_SIZE / 2

const CIRC = 2 * Math.PI * RADIUS

function clamp01(v: number) {
  if (!isFinite(v) || v <= 0) return 0
  return v >= 1 ? 1 : v
}

/** Today's heading, for the app's calendar day rather than the browser's. */
function formatToday(locale: string): string {
  return formatCalendarDate(getTodayDate(), locale, {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  })
}

/**
 * Animates a numeric counter from 0 → target on mount.
 * Decoupled hook so each ticker has its own MotionValue.
 */
function useTickUp(target: number, duration = 1.1) {
  const mv = useMotionValue(0)
  const rounded = useTransform(mv, (v) => Math.round(v))
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    const controls = animate(mv, target, { duration, ease: [0.16, 1, 0.3, 1] })
    const unsub = rounded.on('change', (v) => setDisplay(v))
    return () => {
      controls.stop()
      unsub()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  return display
}

/** The day this card is about, as the card's heading. */
export function TodayHeading() {
  const t = useT()
  return (
    <h2 className="font-display min-w-0 truncate text-base font-semibold text-foreground">
      {formatToday(t.common.locale)}
    </h2>
  )
}

/** Calorie ring: intake against the daily goal. */
export function TodayHero({
  kcalIntake = 0,
  kcalGoal = DEFAULT_NUTRITION_GOALS.calories,
}: TodayHeroProps) {
  const intakeRatio = kcalIntake / Math.max(1, kcalGoal)
  // The ring itself can only fill to 100%, so its arc uses the clamped value.
  const intakePct = clamp01(intakeRatio)

  const displayIntake = useTickUp(kcalIntake)

  const offset = CIRC * (1 - intakePct)

  // Brand green up to the goal, red past it. Compare the unclamped ratio: the
  // clamped one never exceeds 1, which left the over-goal red unreachable.
  const ringColor = intakeRatio > 1 ? 'var(--chart-5)' : 'var(--chart-1)'

  return (
    <div className="relative flex items-center justify-center">
      <div className="relative shrink-0" style={{ width: SVG_SIZE, height: SVG_SIZE }}>
        <svg
          width={SVG_SIZE}
          height={SVG_SIZE}
          viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
          className="rotate-[-90deg]"
          aria-hidden
        >
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke="var(--color-secondary)"
            strokeWidth={STROKE}
          />
          <motion.circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke={ringColor}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={CIRC}
            initial={{ strokeDashoffset: CIRC }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-foreground">
            {displayIntake.toLocaleString()}
          </span>
          <span className="text-xs text-muted-foreground">
            / {kcalGoal.toLocaleString()} kcal
          </span>
        </div>
      </div>
    </div>
  )
}
