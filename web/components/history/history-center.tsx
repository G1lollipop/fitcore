'use client'

import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useT } from '@/lib/i18n/provider'
import { addDays, formatCalendarDate, isDateStr, minutesOfDay } from '@/lib/utils/date'
import { DayLine } from '@/components/dashboard/day-line'
import { TodayMetrics } from '@/components/dashboard/today-metrics'
import { useAppDay } from '@/hooks/use-app-day'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { dayHeadline, pastDayHeadline } from '@/lib/metrics/day-headline'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { readNutritionRange, readWorkoutRange, recordWeekNutrition } from '@/lib/queries/history-reads'
import type { DayChange } from '@/lib/queries/log-changes'
import { sumMacros } from '@/lib/metrics/macros'
import { buildWeek } from '@/lib/metrics/week'
import { cn } from '@/lib/utils'
import { DayTimeline } from './day-timeline'
import { TrendCharts } from './trend-charts'
import { WeekList, WeekStrip } from './week-strip'

/** For targets that could not be read: the charts then draw no goal. */
const NO_GOALS: NutritionGoals = { calories: 0, protein: 0, carbs: 0, fat: 0 }

interface HistoryCenterProps {
  userId?: string
  /** An entry was added, edited or deleted here. */
  onDayChanged?: (change: DayChange) => void
  /** Entries the AI estimated this session that nobody has checked yet. */
  markedIds?: ReadonlySet<string>
  /** The user opened one and saved it, so its numbers are theirs now. */
  onChecked?: (id: string) => void
}

export function HistoryCenter({ userId, onDayChanged, markedIds, onChecked }: HistoryCenterProps) {
  const t = useT()
  const qc = useQueryClient()
  // The selected day is a calendar date in the app time zone, kept as a
  // `YYYY-MM-DD` string. Not a `Date`: stepping a `Date` by a day, or building
  // one from the picker's value, follows the browser's zone and can land on a
  // different day than the one the logs are stored under.
  const todayStr = useAppDay()
  const [selectedStr, setSelectedStr] = useState(todayStr)
  // A new day began: follow it if today was open, and stay on a day picked before it.
  const [lastToday, setLastToday] = useState(todayStr)
  if (todayStr !== lastToday) {
    setLastToday(todayStr)
    if (selectedStr === lastToday) setSelectedStr(todayStr)
  }
  const [trendsOpen, setTrendsOpen] = useState(false)

  const isToday = selectedStr === todayStr
  const isFuture = selectedStr > todayStr
  const weekStart = useMemo(() => addDays(todayStr, -6), [todayStr])

  const shiftDay = (delta: number) => {
    setSelectedStr((cur) => addDays(cur, delta))
  }

  const nutritionQuery = useQuery({ ...recordWeekNutrition(todayStr), enabled: !!userId })

  const workoutQuery = useQuery({
    queryKey: ['workouts', 'range', weekStart, todayStr],
    queryFn: () => readWorkoutRange(weekStart, todayStr),
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  })

  useEffect(() => {
    if (nutritionQuery.data) {
      for (const [date, data] of Object.entries(nutritionQuery.data)) {
        qc.setQueryData(['nutrition', date], data)
      }
    }
  }, [nutritionQuery.data, qc])

  useEffect(() => {
    if (workoutQuery.data) {
      for (const [date, logs] of Object.entries(workoutQuery.data)) {
        qc.setQueryData(['workouts', date], logs)
      }
    }
  }, [workoutQuery.data, qc])

  // The week queries only cover the last 7 days; the date picker reaches any
  // earlier day, which is loaded on its own (under the same `range` prefix,
  // so the logging surfaces' invalidation refreshes it too).
  const outsideWeek = selectedStr < weekStart
  const dayNutritionQuery = useQuery({
    queryKey: ['nutrition', 'range', selectedStr, selectedStr],
    queryFn: () => readNutritionRange(selectedStr, selectedStr),
    enabled: !!userId && outsideWeek,
    staleTime: 5 * 60 * 1000,
  })
  const dayWorkoutQuery = useQuery({
    queryKey: ['workouts', 'range', selectedStr, selectedStr],
    queryFn: () => readWorkoutRange(selectedStr, selectedStr),
    enabled: !!userId && outsideWeek,
    staleTime: 5 * 60 * 1000,
  })

  const foodSource = outsideWeek ? dayNutritionQuery : nutritionQuery
  const workoutSource = outsideWeek ? dayWorkoutQuery : workoutQuery
  const dietData = foodSource.data?.[selectedStr]
  const workoutLogs = workoutSource.data?.[selectedStr]
  const loading = foodSource.isPending || workoutSource.isPending
  // A failed read has no day at all; a day without entries is there, empty.
  const failed = !loading && (!dietData || !workoutLogs)
  // Read before, but not again just now.
  const stale = foodSource.isError || workoutSource.isError
  const problem = stale
    ? t.common.loadFailed.stale
    : dietData && !dietData.goals
      ? t.common.loadFailed.targets
      : null
  const readDayAgain = () => {
    void foodSource.refetch()
    void workoutSource.refetch()
  }

  const foods = (dietData?.dietLogs ?? []).filter((log) => !log.pending)
  const goals = dietData?.goals ?? null
  const totals = sumMacros(foods)
  const workoutCount = workoutLogs?.length ?? 0
  const nowMinutes = useNowMinutes()
  const day = {
    calories: totals.calories,
    calorieGoal: goals?.calories ?? 0,
    protein: totals.protein,
    proteinGoal: goals?.protein ?? 0,
  }
  const headline = isToday
    ? dayHeadline({ ...day, entryCount: foods.length + workoutCount, nowMinutes })
    : pastDayHeadline({ ...day, meals: foods.length, workouts: workoutCount })

  const week = useMemo(
    () => buildWeek(todayStr, nutritionQuery.data, workoutQuery.data),
    [todayStr, nutritionQuery.data, workoutQuery.data]
  )
  const weekGoals = nutritionQuery.data?.[todayStr]?.goals ?? NO_GOALS
  const weekFailed =
    (nutritionQuery.isError && !nutritionQuery.data) || (workoutQuery.isError && !workoutQuery.data)
  const weekNotice = weekFailed && (
    <LoadFailed
      message={t.common.loadFailed.week}
      onRetry={() => {
        void nutritionQuery.refetch()
        void workoutQuery.refetch()
      }}
    />
  )
  const strip = {
    week,
    unread: weekFailed,
    goal: weekGoals.calories,
    selected: selectedStr,
    onSelect: setSelectedStr,
  }

  const trendsButton = (className: string) => (
    <button
      type="button"
      onClick={() => setTrendsOpen(true)}
      className={cn(
        'h-11 items-center text-sm font-bold text-foreground underline-offset-4 hover:underline',
        className
      )}
    >
      {t.history.trends}
      <ChevronRight size={15} aria-hidden className="ml-0.5" />
    </button>
  )

  return (
    // Phone: the page is exactly one screen and the entries scroll inside it.
    // From md up the page scrolls normally.
    <div className="flex h-(--page-h) flex-col md:h-auto lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-h-0 flex-col max-lg:flex-1 lg:pr-12">
        <WeekStrip {...strip} className="shrink-0 pt-1 lg:hidden" />

        <div className="mt-1 flex h-11 shrink-0 items-center md:mt-4 lg:mt-0">
          <label className="relative mr-auto flex h-11 min-w-0 cursor-pointer items-center gap-1 rounded-lg text-sm font-semibold text-foreground focus-within:ring-[3px] focus-within:ring-ring/50">
            <span className="truncate">
              {formatCalendarDate(selectedStr, t.common.locale, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                // Only once it is needed to tell the day apart.
                year: selectedStr.slice(0, 4) === todayStr.slice(0, 4) ? undefined : 'numeric',
              })}
            </span>
            <ChevronDown size={15} className="shrink-0 text-muted-foreground" aria-hidden />
            <input
              type="date"
              value={selectedStr}
              max={todayStr}
              onChange={(e) => {
                if (isDateStr(e.target.value)) setSelectedStr(e.target.value)
              }}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              aria-label={t.history.pickDay}
            />
          </label>
          <button
            type="button"
            onClick={() => shiftDay(-1)}
            aria-label={t.nutrition.prevDay}
            className="flex size-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft size={19} />
          </button>
          <button
            type="button"
            onClick={() => shiftDay(1)}
            // Nothing to log ahead of today: stop at today, not one day past it.
            disabled={isToday || isFuture}
            aria-label={t.nutrition.nextDay}
            className="flex size-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            <ChevronRight size={19} />
          </button>
          {trendsButton('ml-1 flex lg:hidden')}
        </div>

        {loading ? (
          <div className="mt-2 space-y-4">
            <Skeleton className="h-9 w-4/5" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : failed ? (
          <div className="mt-2 border-t border-border py-4">
            <h1 className="text-lg font-bold">{t.history.loadFailed}</h1>
            <Button
              type="button"
              variant="outline"
              className="mt-3 h-11 md:h-11"
              onClick={readDayAgain}
            >
              {t.common.tryAgain}
            </Button>
          </div>
        ) : (
          <>
            <h1 className="font-display max-w-[17em] shrink-0 text-[1.65rem] leading-[1.08] font-extrabold text-balance text-foreground short-phone:text-[1.45rem] max-[359px]:text-[1.35rem] md:text-[2.75rem]">
              {headline}
            </h1>

            {problem && (
              <LoadFailed
                message={problem}
                onRetry={readDayAgain}
                retrying={foodSource.isFetching || workoutSource.isFetching}
                className="mt-3 shrink-0"
              />
            )}

            {foods.length > 0 && (
              <div className="mt-4 shrink-0 short-phone:mt-2 md:mt-8">
                <DayLine
                  entries={foods.map(({ id, logged_at, calories }) => ({
                    id,
                    calories,
                    minutes: minutesOfDay(logged_at),
                  }))}
                  goal={goals?.calories ?? 0}
                  closed={!isToday}
                />
                <div className="mt-3 short-phone:mt-2 md:mt-5">
                  <TodayMetrics
                    protein={totals.protein}
                    proteinGoal={goals ? goals.protein : null}
                    carbs={totals.carbs}
                    carbsGoal={goals ? goals.carbs : null}
                    fat={totals.fat}
                    fatGoal={goals ? goals.fat : null}
                  />
                </div>
              </div>
            )}

            <DayTimeline
              dateStr={selectedStr}
              userId={userId}
              dietData={dietData}
              workoutLogs={workoutLogs}
              markedIds={markedIds}
              onChecked={onChecked}
              onChange={onDayChanged}
              className="mt-2 md:mt-4"
            />
          </>
        )}
      </div>

      <aside className="hidden lg:block lg:border-l lg:border-border lg:pl-8">
        <div className="flex h-11 items-center justify-between">
          <h2 className="text-lg font-extrabold">{t.history.last7Days}</h2>
          {trendsButton('flex')}
        </div>
        {weekNotice}
        <WeekList {...strip} className="mt-2 border-b border-border" />
      </aside>

      {/* Trend charts sheet */}
      <Sheet open={trendsOpen} onOpenChange={setTrendsOpen}>
        <SheetContent side="bottom" className="h-[85dvh] rounded-t-2xl p-0">
          <SheetHeader className="border-b border-border px-5 py-4">
            <SheetTitle className="font-display text-xl font-extrabold">{t.history.last7Days}</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            {weekNotice || <TrendCharts week={week} goals={weekGoals} />}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
