'use client'

import { useT } from '@/lib/i18n/provider'

/** Without a goal, or with one of 0, only what was eaten is shown, as on Today and in Trends. */
interface TodayMetricsProps {
  protein?: number
  proteinGoal?: number | null
  carbs?: number
  carbsGoal?: number | null
  fat?: number
  fatGoal?: number | null
}

/**
 * Protein, carbs and fat against their goals, side by side. Never red: protein is a
 * goal to reach, and carbs and fat only share out the calories, which have a limit
 * and a warning of their own.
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
    { label: t.nutrition.rings.protein, value: protein, goal: proteinGoal },
    { label: t.nutrition.rings.carbs, value: carbs, goal: carbsGoal },
    { label: t.nutrition.rings.fat, value: fat, goal: fatGoal },
  ]

  return (
    <div className="grid grid-cols-3 gap-4">
      {macros.map(({ label, value, goal }) => (
        <div key={label} className="min-w-0">
          <p className="truncate text-xs text-muted-foreground md:text-sm">{label}</p>
          <p className="text-lg leading-tight font-bold whitespace-nowrap text-foreground md:text-xl">
            {Math.round(value)}
            <span className="text-xs font-medium text-muted-foreground md:text-sm">
              {!goal ? ' g' : `/${Math.round(goal)}g`}
            </span>
          </p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-chart-1 transition-[width] duration-500"
              style={{ width: `${goal ? Math.min((value / goal) * 100, 100) : 0}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
