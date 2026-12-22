'use client'

import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

/** Goals are `null` when they could not be read: then only what was eaten is shown. */
interface TodayMetricsProps {
  protein?: number
  proteinGoal?: number | null
  carbs?: number
  carbsGoal?: number | null
  fat?: number
  fatGoal?: number | null
}

/** Protein, carbs and fat against their goals, side by side. */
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
      {macros.map(({ label, value, goal }) => {
        const over = goal !== null && goal > 0 && value > goal
        return (
          <div key={label} className="min-w-0">
            <p className="truncate text-xs text-muted-foreground md:text-sm">{label}</p>
            <p
              className={cn(
                'text-lg leading-tight font-extrabold whitespace-nowrap md:text-xl',
                over ? 'text-destructive' : 'text-foreground'
              )}
            >
              {Math.round(value)}
              <span className="text-xs font-medium text-muted-foreground md:text-sm">
                {goal === null ? ' g' : `/${Math.round(goal)}g`}
              </span>
            </p>
            <div className="mt-1 h-1 bg-border">
              <div
                className={cn(
                  'h-full transition-[width] duration-500',
                  over ? 'bg-destructive' : 'bg-foreground'
                )}
                style={{ width: `${goal ? Math.min((value / goal) * 100, 100) : 0}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
