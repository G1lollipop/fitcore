// web/components/history/trend-charts.tsx
'use client'

import type { ReactNode } from 'react'
import { useT } from '@/lib/i18n/provider'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { averagedDays, streakOf, type WeekDay } from '@/lib/metrics/week'
import { cn } from '@/lib/utils'
import { formatCalendarDate } from '@/lib/utils/date'

interface TrendChartsProps {
  /** Seven days or thirty. */
  week: WeekDay[]
  goals: NutritionGoals
  /** The strength lines, once they are read. They belong under the training minutes. */
  strength?: ReactNode
}

const n = (value: number) => Math.round(value).toLocaleString('en-US')

/** Days between two dates under the thirty bars, counted back from today. */
const DATE_STEP = 14

/**
 * One bar per day. Of seven, each carries its value; of thirty, only the highest
 * does, as there is no room for more. So there is no axis to read against; the
 * dotted line is the goal. What goes past it is darker only for a `limit`, which
 * calories are: protein is a goal to reach, and carbs and fat share out the calories.
 */
function DayBars({
  title,
  summary,
  week,
  value,
  unit,
  goal = 0,
  limit = false,
  lead = false,
}: {
  title: string
  summary: string
  week: WeekDay[]
  value: (day: WeekDay) => number
  unit: string
  goal?: number
  /** Going past the goal is too much. */
  limit?: boolean
  /** Calories and training minutes: larger, and the same size as each other. */
  lead?: boolean
}) {
  const t = useT()
  // Room above the highest bar for its label.
  const top = Math.max(goal, ...week.map(value), 1) * 1.15
  const pct = (v: number) => `${(v / top) * 100}%`
  const dense = week.length > 7
  const round = dense ? 'rounded-t-[2px]' : 'rounded-t-[6px]'
  const highest = Math.max(...week.map(value))
  const peak = week.findLastIndex((day) => value(day) === highest)
  const columns = {
    className: cn('grid', dense ? 'gap-[3px]' : 'gap-2'),
    style: { gridTemplateColumns: `repeat(${week.length}, minmax(0, 1fr))` },
  }

  return (
    <section>
      <h3 className={lead ? 'font-display text-xl leading-tight font-bold md:text-2xl' : 'font-bold'}>
        {title}
      </h3>
      <p className="text-sm text-muted-foreground">{summary}</p>
      <div className={cn('relative mt-3 border-b border-border', lead ? 'h-28 md:h-48' : 'h-20 md:h-24')}>
        <ol aria-label={title} {...columns} className={cn('h-full', columns.className)}>
          {week.map((day, i) => {
            const v = value(day)
            const over = limit && goal > 0 && v > goal
            return (
              <li key={day.date} className="relative h-full">
                <span className="sr-only">
                  {formatCalendarDate(day.date, 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })}:{' '}
                  {day.logged ? `${n(v)} ${unit}` : t.progress.dayNothing}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-x-0 bottom-0 mx-auto max-w-10 bg-chart-1',
                    !over && round
                  )}
                  style={{ height: pct(over ? goal : v), minHeight: v > 0 ? 2 : 0 }}
                />
                {over && (
                  <span
                    aria-hidden
                    className={cn('absolute inset-x-0 mx-auto max-w-10 bg-foreground', round)}
                    style={{ bottom: pct(goal), height: pct(v - goal), minHeight: 2 }}
                  />
                )}
                {v > 0 && (!dense || i === peak) && (
                  <span
                    aria-hidden
                    // The page colour behind it keeps the goal line out of the digits.
                    className="absolute left-1/2 z-10 -translate-x-1/2 bg-popover px-0.5 text-xs leading-4 font-bold whitespace-nowrap text-foreground"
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
      <ol
        aria-hidden
        {...columns}
        className={cn('mt-1.5 text-center text-[13px] text-muted-foreground', columns.className)}
      >
        {week.map((day, i) => {
          const isToday = i === week.length - 1
          const dated = dense && (week.length - 1 - i) % DATE_STEP === 0
          return (
            <li
              key={day.date}
              className={cn(
                isToday && 'font-bold text-foreground',
                // A date is wider than its bar: it starts there, or for today ends there.
                dense && 'flex h-5 whitespace-nowrap',
                dense && isToday && 'justify-end'
              )}
            >
              {dense
                ? dated && formatCalendarDate(day.date, 'en-US', { month: 'short', day: 'numeric' })
                : formatCalendarDate(day.date, 'en-US', { weekday: 'short' })}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/**
 * Food and training per day, each measure on its own scale. The last day is today.
 * Calories and training minutes lead, at the same size; the strength lines and the
 * macros follow, on wide screens under the one they belong to.
 */
export function TrendCharts({ week, goals, strength }: TrendChartsProps) {
  const t = useT()
  const eating = averagedDays(week)
  const average = (value: (day: WeekDay) => number) =>
    eating.reduce((sum, day) => sum + value(day), 0) / eating.length
  const nothing = week.some((day) => day.calories > 0) ? t.trends.noFullDay : t.trends.nothing
  const versusGoal = (value: (day: WeekDay) => number, goal: number, unit: string) =>
    [
      eating.length ? t.trends.average(`${n(average(value))}${unit}`, eating.length) : nothing,
      goal > 0 ? `goal ${n(goal)}${unit}` : null,
    ]
      .filter(Boolean)
      .join(', ')

  const workouts = week.reduce((sum, day) => sum + day.workouts, 0)
  const minutes = week.reduce((sum, day) => sum + day.minutes, 0)
  const burned = week.reduce((sum, day) => sum + day.burned, 0)
  const streak = streakOf(week)
  // It runs to the first day shown, so it may have begun before that.
  const streakIsCut = week[0]?.logged === true && !week.slice(0, -1).some((day) => !day.logged)

  return (
    <div className="grid gap-x-12 gap-y-8 md:grid-cols-2 md:gap-y-10">
      <DayBars
        title={t.history.caloriesTrend}
        summary={`${versusGoal((d) => d.calories, goals.calories, '')}${streak > 1 ? `. ${t.progress.streak(streak, streakIsCut)}` : ''}`}
        week={week}
        value={(d) => d.calories}
        unit={t.common.kcal}
        goal={goals.calories}
        limit
        lead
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
        lead
      />
      {/* Nothing at all while it is not read: an empty cell would still take a gap. */}
      {strength && <div className="md:order-last">{strength}</div>}
      <div className="space-y-6">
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
      </div>
    </div>
  )
}
