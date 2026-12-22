// web/components/history/trend-charts.tsx
'use client'

import { useT } from '@/lib/i18n/provider'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { averagedDays, streakOf, type WeekDay } from '@/lib/metrics/week'
import { cn } from '@/lib/utils'
import { formatCalendarDate } from '@/lib/utils/date'

interface TrendChartsProps {
  week: WeekDay[]
  goals: NutritionGoals
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

/**
 * Seven labelled bars. Every bar carries its value, so there is no axis to read
 * against; the dotted line is the goal, and what goes past it is red.
 */
function DayBars({
  title,
  summary,
  week,
  value,
  unit,
  goal = 0,
  tall = false,
}: {
  title: string
  summary: string
  week: WeekDay[]
  value: (day: WeekDay) => number
  unit: string
  goal?: number
  tall?: boolean
}) {
  // Room above the highest bar for its label.
  const top = Math.max(goal, ...week.map(value), 1) * 1.15
  const pct = (v: number) => `${(v / top) * 100}%`

  return (
    <section>
      <h3 className="text-lg font-extrabold">{title}</h3>
      <p className="text-sm text-muted-foreground">{summary}</p>
      <div className={cn('relative mt-3 border-b border-border', tall ? 'h-40 md:h-48' : 'h-24')}>
        <ol className="grid h-full grid-cols-7 gap-2 md:gap-4">
          {week.map((day) => {
            const v = value(day)
            const over = goal > 0 && v > goal
            return (
              <li key={day.date} className="relative h-full">
                <span className="sr-only">
                  {formatCalendarDate(day.date, 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })}:{' '}
                  {n(v)} {unit}
                </span>
                <span
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 mx-auto max-w-12 bg-foreground"
                  style={{ height: pct(over ? goal : v), minHeight: v > 0 ? 2 : 0 }}
                />
                {over && (
                  <span
                    aria-hidden
                    className="absolute inset-x-0 mx-auto max-w-12 bg-destructive"
                    style={{ bottom: pct(goal), height: pct(v - goal), minHeight: 2 }}
                  />
                )}
                {v > 0 && (
                  <span
                    aria-hidden
                    className={cn(
                      // The page colour behind it keeps the goal line out of the digits.
                      'absolute left-1/2 z-10 -translate-x-1/2 bg-popover px-0.5 text-xs leading-4 font-bold whitespace-nowrap',
                      over ? 'text-destructive' : 'text-foreground'
                    )}
                    style={{ bottom: `calc(${pct(v)} + 2px)` }}
                  >
                    {n(v)}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
        {goal > 0 && (
          <span
            aria-hidden
            className="absolute inset-x-0 border-t-2 border-dotted border-muted-foreground"
            style={{ bottom: pct(goal) }}
          />
        )}
      </div>
      <ol aria-hidden className="mt-1.5 grid grid-cols-7 gap-2 text-center text-[13px] text-muted-foreground md:gap-4">
        {week.map((day, i) => (
          <li key={day.date} className={cn(i === week.length - 1 && 'font-bold text-foreground')}>
            {formatCalendarDate(day.date, 'en-US', { weekday: 'short' })}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Food and training over the last seven days, each measure on its own scale. */
export function TrendCharts({ week, goals }: TrendChartsProps) {
  const t = useT()
  const eating = averagedDays(week)
  const average = (value: (day: WeekDay) => number) =>
    eating.reduce((sum, day) => sum + value(day), 0) / eating.length
  const nothing = week.some((day) => day.calories > 0) ? t.trends.noFullDay : t.trends.nothing
  const versusGoal = (value: (day: WeekDay) => number, goal: number, unit: string) =>
    [
      eating.length ? t.trends.average(`${n(average(value))}${unit}`) : nothing,
      goal > 0 ? `goal ${n(goal)}${unit}` : null,
    ]
      .filter(Boolean)
      .join(', ')

  const workouts = week.reduce((sum, day) => sum + day.workouts, 0)
  const minutes = week.reduce((sum, day) => sum + day.minutes, 0)
  const burned = week.reduce((sum, day) => sum + day.burned, 0)
  const streak = streakOf(week)

  return (
    <div className="space-y-8">
      <DayBars
        title={t.history.caloriesTrend}
        summary={`${versusGoal((d) => d.calories, goals.calories, '')}${streak > 1 ? `. Logged ${streak} days in a row.` : ''}`}
        week={week}
        value={(d) => d.calories}
        unit={t.common.kcal}
        goal={goals.calories}
        tall
      />
      <div className="grid gap-8 md:grid-cols-2">
        <DayBars
          title={t.nutrition.rings.protein}
          summary={versusGoal((d) => d.protein, goals.protein, ' g')}
          week={week}
          value={(d) => d.protein}
          unit="g"
          goal={goals.protein}
        />
        <DayBars
          title={t.nutrition.rings.carbs}
          summary={versusGoal((d) => d.carbs, goals.carbs, ' g')}
          week={week}
          value={(d) => d.carbs}
          unit="g"
          goal={goals.carbs}
        />
        <DayBars
          title={t.nutrition.rings.fat}
          summary={versusGoal((d) => d.fat, goals.fat, ' g')}
          week={week}
          value={(d) => d.fat}
          unit="g"
          goal={goals.fat}
        />
        <DayBars
          title={t.history.trainingMinutes}
          summary={
            workouts
              ? `${workouts} ${workouts === 1 ? 'workout' : 'workouts'}, ${n(minutes)} min, ${n(burned)} ${t.common.kcal} burned`
              : 'No workouts'
          }
          week={week}
          value={(d) => d.minutes}
          unit="min"
        />
      </div>
    </div>
  )
}
