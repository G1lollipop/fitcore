'use client'

import { motion } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'

interface TodayMetricsProps {
  protein?: number
  proteinGoal?: number
  carbs?: number
  carbsGoal?: number
  fat?: number
  fatGoal?: number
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
      className="flex flex-col gap-3"
    >
      {macros.map(({ label, value, goal, color }) => {
        const pct = goal && goal > 0 ? Math.min((value / goal) * 100, 100) : 0
        const overGoal = goal > 0 && value > goal
        return (
          // The column is too narrow for label | bar | value in one row, so the
          // bar gets its own line under the label and value.
          <div key={label} className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5">
            <span className="order-1 min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
              {label}
            </span>
            <div className="relative order-3 h-1.5 basis-full overflow-hidden rounded-full bg-secondary">
              <div
                className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
                style={{
                  backgroundColor: color,
                  width: `${pct}%`,
                }}
              />
              {overGoal && (
                <div
                  className="absolute inset-y-0 right-0 rounded-r-full bg-destructive"
                  style={{ left: `${(goal / value) * 100}%` }}
                />
              )}
            </div>
            <span
              className={`order-2 text-right text-xs font-semibold tabular-nums ${
                overGoal ? 'text-destructive' : 'text-foreground'
              }`}
            >
              {value}
              <span className="text-[11px] font-normal text-muted-foreground">
                /{goal ?? '—'}g
              </span>
            </span>
          </div>
        )
      })}
    </motion.div>
  )
}
