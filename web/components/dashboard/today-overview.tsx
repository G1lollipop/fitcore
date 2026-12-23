'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { EntryRow, mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { nutritionKey } from '@/lib/queries/history'
import { readNutritionDay } from '@/lib/queries/history-reads'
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
  className?: string
}

const NONE: ReadonlySet<string> = new Set()

/** Everything logged today. The totals are in the panel beside it. */
export function TodayOverview({
  userId,
  date,
  dietLogs = [],
  workoutLogs = [],
  goals,
  markedIds = NONE,
  onEdit = () => {},
  resultIds = NONE,
  className,
}: TodayOverviewProps) {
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
  const listRef = useNewestInSight(entries)

  if (entries.length === 0) return null

  return (
    // On phones it is as tall as its rows need, up to the space there is, and then
    // scrolls: the page itself stays one screen.
    <div
      ref={listRef}
      className={cn(
        // The padding is room for the rows' tint.
        'relative -mx-2 px-2 max-md:max-h-max max-md:flex-[1000_1_0] max-md:overflow-y-auto max-md:overscroll-contain',
        entries.length > 1 ? 'max-md:min-h-22' : 'max-md:min-h-12.5',
        className
      )}
    >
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
    // Not its rectangle: that is a few pixels off while the row settles in.
    const top = row.offsetTop
    const bottom = top + row.offsetHeight
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    else if (top < list.scrollTop) list.scrollTop = top
  })
  return listRef
}
