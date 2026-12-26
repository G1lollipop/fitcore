'use client'

import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { LogHeading } from '@/components/dashboard/today-headline'
import { EntryRow, mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { nutritionKey } from '@/lib/queries/history'
import { readNutritionDay } from '@/lib/queries/history-reads'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { getTodayDate } from '@/lib/utils/date'

interface TodayOverviewProps {
  userId?: string
  /** The day `dietLogs` and `workoutLogs` were read for. */
  date?: string
  dietLogs?: DietLogItem[]
  workoutLogs?: WorkoutLogItem[]
  /** `null` when they could not be read. */
  goals: NutritionGoals | null
  /** Entries the AI estimated that the user has not checked yet. */
  markedIds?: ReadonlySet<string>
  onEdit?: (entry: DayEntry) => void
  /**
   * Entries the Quick Log result above is already showing. They are left out here.
   */
  resultIds?: ReadonlySet<string>
  /** Under the Quick Log result, which has the heading. */
  headless?: boolean
  /** At the end of the heading. */
  children?: ReactNode
  className?: string
}

const NONE: ReadonlySet<string> = new Set()

/**
 * Everything logged today, from `md` on. The totals are in the panel beside it. Phones have
 * one line instead (`logged-today-line.tsx`).
 */
export function TodayOverview({
  userId,
  date,
  dietLogs = [],
  workoutLogs = [],
  goals,
  markedIds = NONE,
  onEdit = () => {},
  resultIds = NONE,
  headless = false,
  children,
  className,
}: TodayOverviewProps) {
  const t = useT()
  const today = getTodayDate()
  // Same query as the "Today's meals" sheet; here it only supplies lines still being parsed,
  // which Quick Log puts in this cache and not in the dashboard's. It starts from
  // the dashboard's rows instead of reading them again, unless those are
  // yesterday's because the page stayed open past midnight.
  const { data: day } = useQuery({
    queryKey: nutritionKey(today),
    queryFn: () => readNutritionDay(today),
    enabled: !!userId,
    staleTime: 60_000,
    initialData: () => (date === today ? { goals, dietLogs } : undefined),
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

  if (entries.length === 0) return null

  return (
    <section className={cn('flex flex-col', className)}>
      {!headless && <LogHeading title={t.dashboard.overview.logged}>{children}</LogHeading>}
      {/* The padding is room for the rows' tint. */}
      <div className="relative -mx-2 min-h-0 px-2">
        {entries.map((entry) => (
          <EntryRow
            key={entry.log.id}
            entry={entry}
            marked={markedIds.has(entry.log.id)}
            settle={!known.has(entry.log.id)}
            onEdit={onEdit}
          />
        ))}
      </div>
    </section>
  )
}
