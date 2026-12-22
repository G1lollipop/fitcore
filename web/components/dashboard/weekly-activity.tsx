'use client'

import type { WeeklyTrendData } from '@/app/actions/types'
import { LoadFailed } from '@/components/ui/load-failed'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { weekdayIndex } from '@/lib/utils/date'

interface WeeklyActivityProps {
  data?: WeeklyTrendData
  /** Set when the week could not be read: reads it again. */
  onRetry?: () => void
  retrying?: boolean
  className?: string
}

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

/** Calories eaten per day this week, today in ink, with the week's totals. */
export function WeeklyActivity({ data, onRetry, retrying, className }: WeeklyActivityProps) {
  const t = useT()
  const text = t.dashboard.weeklyTrend
  if (!data) {
    return onRetry ? (
      <section className={className}>
        <h2 className="text-lg font-extrabold">{text.title}</h2>
        <LoadFailed message={t.common.loadFailed.week} onRetry={onRetry} retrying={retrying} />
      </section>
    ) : null
  }

  const peak = Math.max(1, ...data.days.map((day) => day.kcalIntake))
  const eaten = data.days.reduce((sum, day) => sum + day.kcalIntake, 0)
  const burned = data.days.reduce((sum, day) => sum + day.kcalBurn, 0)

  return (
    <section className={className}>
      <h2 className="text-lg font-extrabold">{text.title}</h2>
      <p className="text-sm text-muted-foreground">
        {kcal(eaten)} {t.common.kcal} {text.eaten}, {kcal(burned)} {text.burned}
      </p>
      <ol className="mt-4 grid grid-cols-7 gap-3">
        {data.days.map((day) => (
          <li
            key={day.dateIso}
            title={`${kcal(day.kcalIntake)} ${t.common.kcal}`}
            className={cn(
              'flex flex-col text-center text-[13px]',
              day.isToday ? 'font-bold text-foreground' : 'text-muted-foreground'
            )}
          >
            <span className="flex h-20 items-end border-b border-border">
              <span
                className={cn('w-full', day.isToday ? 'bg-foreground' : 'bg-chart-3')}
                style={{
                  height: `${(day.kcalIntake / peak) * 100}%`,
                  minHeight: day.kcalIntake > 0 ? 3 : 0,
                }}
              />
            </span>
            <span className="mt-1.5">{t.dashboard.weekdays[weekdayIndex(day.dateIso)]}</span>
            <span className="sr-only">
              {kcal(day.kcalIntake)} {t.common.kcal}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
