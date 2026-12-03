'use client'

import { motion } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'

interface TodayMetricsProps {
  userId?: string
  protein?: number
  proteinGoal?: number
  carbs?: number
  carbsGoal?: number
  fat?: number
  fatGoal?: number
  /** Render without its own glass card (for the combined overview). */
  embedded?: boolean
}

const MACRO_COLORS = {
  protein: 'var(--chart-1)',
  carbs: 'var(--chart-2)',
  fat: 'var(--chart-3)',
} as const

/**
 * Home-card macro summary: protein / carbs / fat rendered as three
 * horizontal progress bars showing label | fill bar | value / goal.
 * Compact enough to fit a single phone viewport without scrolling.
 */
export function TodayMetrics({
  protein = 0,
  proteinGoal = 0,
  carbs = 0,
  carbsGoal = 0,
  fat = 0,
  fatGoal = 0,
}: TodayMetricsProps) {
  const t = useT()

  const macros = [
    { label: t.nutrition.rings.protein, value: protein, goal: proteinGoal, color: MACRO_COLORS.protein },
    { label: t.nutrition.rings.carbs, value: carbs, goal: carbsGoal, color: MACRO_COLORS.carbs },
    { label: t.nutrition.rings.fat, value: fat, goal: fatGoal, color: MACRO_COLORS.fat },
  ]

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1], delay: 0.05 }}
      className="flex h-full flex-col justify-center gap-2 md:gap-3"
    >
      {macros.map(({ label, value, goal, color }) => {
        const pct = goal && goal > 0 ? Math.min((value / goal) * 100, 100) : 0
        const overGoal = goal > 0 && value > goal
        return (
          // On a phone the column is too narrow for label | bar | value in one
          // row (the bar shrank to a sliver), so the bar gets its own line
          // under the label and value; from md up they share one row.
          <div key={label} className="flex flex-wrap items-center gap-x-2 gap-y-1 md:flex-nowrap">
            <span className="order-1 min-w-0 flex-1 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground/80 md:w-14 md:flex-none md:shrink-0">
              {label}
            </span>
            <div className="relative order-3 h-2 basis-full rounded-full bg-secondary/60 overflow-hidden shadow-inner md:order-2 md:h-3 md:flex-1 md:basis-auto">
              {/* The colours are CSS variables, so transparency goes through
                  color-mix: appending hex alpha ("var(--chart-1)88") is
                  invalid CSS and drops the whole fill. */}
              <div
                className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
                style={{
                  background: `linear-gradient(to right, ${color}, color-mix(in oklch, ${color} 55%, transparent))`,
                  width: `${pct}%`,
                  boxShadow: `0 0 6px color-mix(in oklch, ${color} 25%, transparent)`,
                }}
              />
              {overGoal && (
                <div
                  className="absolute inset-y-0 right-0 rounded-r-full bg-destructive/60"
                  style={{ left: `${(goal / value) * 100}%` }}
                />
              )}
            </div>
            <span
              className={`order-2 text-[10px] tabular-nums text-right font-medium md:order-3 md:w-14 ${
                overGoal ? 'text-destructive' : 'text-muted-foreground'
              }`}
            >
              {value}
              <span className="text-[9px] font-normal text-muted-foreground/60">
                /{goal ?? '—'}g
              </span>
            </span>
          </div>
        )
      })}
    </motion.div>
  )
}
