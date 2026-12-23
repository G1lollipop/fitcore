'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { DayLine } from '@/components/dashboard/day-line'
import { EntryRow, mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import type { EntryDays } from '@/components/log-form/when-fields'
import { TodayDietDetails } from '@/components/dashboard/today-diet-details'
import { TodayMetrics } from '@/components/dashboard/today-metrics'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useT } from '@/lib/i18n/provider'
import { DEFAULT_NUTRITION_GOALS } from '@/lib/metrics/goals'
import { nutritionKey } from '@/lib/queries/history'
import { readNutritionDay } from '@/lib/queries/history-reads'
import { cn } from '@/lib/utils'
import { getTodayDate, minutesOfDay } from '@/lib/utils/date'

interface TodayOverviewProps {
  userId?: string
  /** The day `dietLogs` and `workoutLogs` were read for. */
  date?: string
  dietLogs?: DietLogItem[]
  workoutLogs?: WorkoutLogItem[]
  /** Goals are `null` when they could not be read. */
  kcalGoal?: number | null
  protein?: number
  proteinGoal?: number | null
  carbs?: number
  carbsGoal?: number | null
  fat?: number
  fatGoal?: number | null
  /** Entries the AI estimated that the user has not checked yet. */
  markedIds?: ReadonlySet<string>
  onEdit?: (entry: DayEntry) => void
  /** Reconcile Today after an edit or delete in the "Today's meals" sheet. */
  onDietChanged?: (saved?: DietLogItem, days?: EntryDays) => void
  /**
   * Entries the Quick Log result above is already showing. They are left out of
   * the list, and phones drop the chart to make room for the result.
   */
  resultIds?: ReadonlySet<string>
  className?: string
}

const NONE: ReadonlySet<string> = new Set()

/** The day so far: calorie line, macros, and everything logged. */
export function TodayOverview({
  userId,
  date,
  dietLogs = [],
  workoutLogs = [],
  kcalGoal = DEFAULT_NUTRITION_GOALS.calories,
  markedIds = NONE,
  onEdit = () => {},
  onDietChanged,
  resultIds = NONE,
  className,
  ...macros
}: TodayOverviewProps) {
  const t = useT()
  const text = t.dashboard.overview
  const today = getTodayDate()
  // Same query as the sheet; here it only supplies lines still being parsed,
  // which Quick Log puts in this cache and not in the dashboard's. It starts from
  // the dashboard's rows instead of reading them again, unless those are
  // yesterday's because the page stayed open past midnight.
  const { data: day } = useQuery({
    queryKey: nutritionKey(today),
    queryFn: () => readNutritionDay(today),
    enabled: !!userId,
    staleTime: 60_000,
    initialData: () =>
      date === today
        ? {
            goals:
              kcalGoal === null
                ? null
                : {
                    calories: kcalGoal,
                    protein: macros.proteinGoal ?? DEFAULT_NUTRITION_GOALS.protein,
                    carbs: macros.carbsGoal ?? DEFAULT_NUTRITION_GOALS.carbs,
                    fat: macros.fatGoal ?? DEFAULT_NUTRITION_GOALS.fat,
                  },
            dietLogs,
          }
        : undefined,
  })
  const pending = day?.dietLogs.filter((log) => log.pending) ?? []
  const entries = mergeEntries([...dietLogs, ...pending], workoutLogs).filter(
    ({ log }) => !resultIds.has(log.id)
  )
  // Entries that do not settle in here: the page opened with them, or they already
  // did so in the Quick Log result.
  const [known, setKnown] = useState<ReadonlySet<string>>(
    () => new Set(entries.map(({ log }) => log.id))
  )
  if ([...resultIds].some((id) => !known.has(id))) setKnown(new Set([...known, ...resultIds]))
  const listRef = useNewestInSight(entries)
  const kcal = dietLogs.reduce((sum, log) => sum + log.calories, 0)

  return (
    <section className={cn('flex flex-col', className)}>
      <div className={cn('shrink-0', resultIds.size > 0 && 'max-md:hidden')}>
        <DayLine
          entries={dietLogs.map(({ id, logged_at, calories }) => ({
            id,
            calories,
            minutes: minutesOfDay(logged_at),
          }))}
          goal={kcalGoal ?? 0}
          moves
        />
        <div className="mt-3 short-phone:mt-2 md:mt-5">
          <TodayMetrics {...macros} />
        </div>
      </div>

      <Sheet>
        <SheetTrigger asChild>
          <button
            type="button"
            suppressHydrationWarning
            className="mt-1 flex min-h-11 w-full shrink-0 items-center justify-between gap-2 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground md:mt-3"
          >
            <span className="font-semibold text-foreground">{text.todaysMeals}</span>
            <span className="inline-flex items-center gap-1">
              {dietLogs.length === 0
                ? text.noMeals
                : `${text.items(dietLogs.length)} · ${Math.round(kcal).toLocaleString('en-US')} ${t.common.kcal}`}
              <ChevronRight size={14} aria-hidden />
            </span>
          </button>
        </SheetTrigger>
        <SheetContent side="bottom" className="h-[85dvh] rounded-t-2xl p-0">
          <SheetHeader className="px-4 pt-5 pb-2">
            <SheetTitle className="font-display text-lg">{text.todaysMeals}</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <TodayDietDetails
              userId={userId}
              markedIds={markedIds}
              onDietChanged={onDietChanged}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* On phones the list takes the space that is left and scrolls inside it,
          so the page itself stays one screen. */}
      <div
        ref={listRef}
        className={cn(
          // The padding is room for the rows' tint.
          'relative -mx-2 px-2 max-md:flex-1 max-md:basis-0 max-md:overflow-y-auto max-md:overscroll-contain',
          entries.length > 0 ? 'max-md:min-h-22' : 'max-md:min-h-11'
        )}
      >
        {entries.length === 0 && resultIds.size === 0 ? (
          <p className="py-3 text-[17px] text-muted-foreground">
            {text.empty}
          </p>
        ) : (
          entries.map((entry) => (
            <EntryRow
              key={entry.log.id}
              entry={entry}
              marked={markedIds.has(entry.log.id)}
              settle={!known.has(entry.log.id)}
              onEdit={onEdit}
            />
          ))
        )}
      </div>
    </section>
  )
}

/**
 * Keeps the newest entry in sight: the list opens at its end, and goes to an entry
 * that was added. It stays where the user scrolled it for anything else.
 */
function useNewestInSight(entries: DayEntry[]) {
  const listRef = useRef<HTMLDivElement>(null)
  const seen = useRef<ReadonlySet<string> | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    const before = seen.current
    seen.current = new Set(entries.map(({ log }) => log.id))
    if (!list) return
    if (!before) {
      list.scrollTop = list.scrollHeight
      return
    }
    // Only the list moves, never the page.
    const added = entries.findLastIndex(({ log }) => !before.has(log.id))
    const row = list.children[added]
    if (!(row instanceof HTMLElement)) return
    const edges = list.getBoundingClientRect()
    const { top, bottom } = row.getBoundingClientRect()
    if (bottom > edges.bottom) list.scrollTop += bottom - edges.bottom
    else if (top < edges.top) list.scrollTop -= edges.top - top
  })
  return listRef
}
