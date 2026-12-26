'use client'

import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { useT } from '@/lib/i18n/provider'
import { addDays, formatDayLabel, isDateStr, minutesOfDay } from '@/lib/utils/date'
import { DayLine } from '@/components/dashboard/day-line'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { TodayMetrics } from '@/components/dashboard/today-metrics'
import { useAppDay } from '@/hooks/use-app-day'
import { useDayLog } from '@/hooks/use-day-log'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { dayHeadline, pastDayHeadline } from '@/lib/metrics/day-headline'
import { readNutritionRange, readWorkoutRange, recordWeekNutrition } from '@/lib/queries/history-reads'
import type { DayChange } from '@/lib/queries/log-changes'
import { isOutOfDate, isUnread } from '@/lib/queries/read-state'
import { sumMacros } from '@/lib/metrics/macros'
import { buildWeek } from '@/lib/metrics/week'
import { cn } from '@/lib/utils'
import { DayTimeline } from './day-timeline'
import { TrendsSheet } from './trends-sheet'
import { WeekList, WeekStrip } from './week-strip'

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

interface HistoryCenterProps {
  userId?: string
  /** An entry was added, edited or deleted here. */
  onDayChanged?: (change: DayChange) => void
  /** Whether this tab is the one on screen: it stays mounted behind the others. */
  visible?: boolean
  /** Goes up when Record is opened to see today. */
  todayVisits?: number
  /** A tap on an entry of today. True: Today has a page for it, and opened that. */
  onOpenToday?: (entry: DayEntry) => boolean
  /** A sentence logged to an earlier day became these entries. */
  onEstimated?: (ids: string[]) => void
  /** Entries the AI estimated this session that nobody has checked yet. */
  markedIds?: ReadonlySet<string>
  /** The user opened one and saved it, so its numbers are theirs now. */
  onChecked?: (id: string) => void
}

export function HistoryCenter({
  userId,
  onDayChanged,
  visible = true,
  todayVisits = 0,
  onOpenToday,
  onEstimated,
  markedIds,
  onChecked,
}: HistoryCenterProps) {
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
  const [lastVisit, setLastVisit] = useState(todayVisits)
  if (todayVisits !== lastVisit) {
    setLastVisit(todayVisits)
    setSelectedStr(todayStr)
  }
  const [trendsOpen, setTrendsOpen] = useState(false)

  const isToday = selectedStr === todayStr
  const isFuture = selectedStr > todayStr
  // Up here, because the list below goes away while another day loads.
  const dayLog = useDayLog({ userId, date: selectedStr, visible, onEstimated, onDayChanged })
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
    queryFn: () => readNutritionRange(qc, selectedStr, selectedStr),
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
  const unread = isUnread(foodSource) || isUnread(workoutSource)
  const loading = !unread && (foodSource.isPending || workoutSource.isPending)
  // A failed read has no day at all; a day without entries is there, empty.
  const failed = !loading && (!dietData || !workoutLogs)
  // Read before, but not again just now.
  const stale = isOutOfDate(foodSource) || isOutOfDate(workoutSource)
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
  const weekFailed = isUnread(nutritionQuery) || isUnread(workoutQuery)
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
    // Nor are they known to be while they are still being read.
    unread: !nutritionQuery.data || !workoutQuery.data,
    goal: nutritionQuery.data?.[todayStr]?.goals?.calories ?? 0,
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
    // The page scrolls as one, at every width: a day can hold many entries, and a list
    // that scrolls inside a phone's page leaves them only a strip.
    <div className="flex flex-col wide:grid wide:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col wide:pr-12">
        <WeekStrip {...strip} className="shrink-0 pt-1 wide:hidden" />

        {/* Stays under the top bar, so another day is one tap away however long this one is. */}
        <div className="sticky top-[calc(var(--topbar-h)+env(safe-area-inset-top))] z-20 -mx-4 mt-1 flex h-11 shrink-0 items-center bg-background px-4 sideways:static md:static md:mx-0 md:mt-4 md:px-0 wide:mt-0">
          <label className="relative mr-auto flex h-11 min-w-0 cursor-pointer items-center gap-1 rounded-lg text-sm font-semibold text-foreground focus-within:ring-[3px] focus-within:ring-ring/50">
            <span className="truncate">
              {formatDayLabel(selectedStr, t.common.locale)}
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
          {trendsButton('ml-1 flex wide:hidden')}
        </div>

        {loading ? (
          <div className="mt-2 space-y-4">
            <Skeleton className="h-9 w-4/5" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : failed ? (
          <div className="mt-2 py-4">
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
            <h1 className="font-display max-w-[17em] shrink-0 text-[1.65rem] leading-[1.08] font-bold text-balance text-foreground short-phone:text-[1.45rem] max-[359px]:text-[1.35rem] md:text-[2.75rem]">
              {headline}
            </h1>

            {/* On phones the entries come before the chart, and this line stands for it. */}
            {foods.length > 0 && (
              <p className="mt-1 text-sm text-muted-foreground md:hidden">
                {t.history.eatenOf(kcal(totals.calories), goals?.calories ? kcal(goals.calories) : null)}
              </p>
            )}

            {problem && (
              <LoadFailed
                message={problem}
                onRetry={readDayAgain}
                retrying={[foodSource, workoutSource].some((q) => q.isFetching && !q.isPaused)}
                className="mt-3 shrink-0"
              />
            )}

            {foods.length > 0 && (
              <div className="shrink-0 max-md:order-1 max-md:mt-6 md:mt-8">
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
              dayLog={isToday || isFuture ? undefined : dayLog}
              userId={userId}
              dietData={dietData}
              workoutLogs={workoutLogs}
              markedIds={markedIds}
              onChecked={onChecked}
              onOpen={isToday ? onOpenToday : undefined}
              onChange={onDayChanged}
              className="mt-1 md:mt-4"
            />
          </>
        )}
      </div>

      <aside className="on-panel hidden self-start rounded-[2rem] bg-panel px-7 py-5 wide:sticky wide:top-20 wide:block">
        <div className="flex h-11 items-center justify-between">
          <h2 className="font-display text-xl font-bold">{t.history.last7Days}</h2>
          {trendsButton('flex')}
        </div>
        {weekNotice}
        <WeekList {...strip} className="mt-2" />
      </aside>

      <TrendsSheet
        open={trendsOpen}
        onOpenChange={setTrendsOpen}
        userId={userId}
        today={todayStr}
        food={nutritionQuery}
        workouts={workoutQuery}
      />
    </div>
  )
}
