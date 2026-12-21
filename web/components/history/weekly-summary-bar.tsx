// web/components/history/weekly-summary-bar.tsx
'use client'

import { TrendingUp } from 'lucide-react'
import { useMemo } from 'react'
import { addDays } from '@/lib/utils/date'
import type { NutritionDayData } from '@/app/actions/history'
import type { WorkoutLogItem } from '@/app/actions/types'

interface WeeklySummaryBarProps {
  dietWeekData?: Record<string, NutritionDayData>
  workoutWeekData?: Record<string, WorkoutLogItem[]>
  todayStr: string
  onOpenTrends?: () => void
}

function computeStreak(
  dietWeekData: Record<string, NutritionDayData> | undefined,
  workoutWeekData: Record<string, WorkoutLogItem[]> | undefined,
  todayStr: string
): number {
  let streak = 0
  for (let i = 0; i < 7; i++) {
    const dateStr = addDays(todayStr, -i)
    const hasDiet = (dietWeekData?.[dateStr]?.dietLogs?.length ?? 0) > 0
    const hasWorkout = (workoutWeekData?.[dateStr]?.length ?? 0) > 0
    if (hasDiet || hasWorkout) {
      streak++
    } else {
      break
    }
  }
  return streak
}

export function WeeklySummaryBar({
  dietWeekData,
  workoutWeekData,
  todayStr,
  onOpenTrends,
}: WeeklySummaryBarProps) {
  const totals = useMemo(() => {
    let kcal = 0
    let workouts = 0
    let minutes = 0
    for (const day of Object.values(dietWeekData ?? {})) {
      for (const log of day.dietLogs ?? []) {
        kcal += log.calories ?? 0
      }
    }
    for (const logs of Object.values(workoutWeekData ?? {})) {
      workouts += logs.length
      for (const l of logs) {
        minutes += l.duration_minutes ?? 0
      }
    }
    const streak = computeStreak(dietWeekData, workoutWeekData, todayStr)
    return { kcal, workouts, minutes, streak }
  }, [dietWeekData, workoutWeekData, todayStr])

  return (
    <div className="glass glass-highlight shrink-0 rounded-2xl py-1.5 pl-3.5 pr-1.5">
      <div className="flex items-center justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
          <span className="font-semibold text-foreground">This week</span>
          <span>{totals.kcal.toLocaleString()} kcal</span>
          <span>{totals.workouts} workouts</span>
          <span>{totals.minutes} min</span>
          {totals.streak > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              🔥 {totals.streak}d streak
            </span>
          )}
        </div>
        {onOpenTrends && (
          <button
            type="button"
            onClick={onOpenTrends}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/10 md:h-9"
          >
            <TrendingUp size={13} />
            Trends
          </button>
        )}
      </div>
    </div>
  )
}
