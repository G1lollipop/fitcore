'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
  const { listRef, above, showEarlier } = useNewestInSight(entries)

  if (entries.length === 0) return null

  return (
    // On phones it is as tall as its rows need, up to the space there is, and then the
    // rows scroll: the page itself stays one screen. It gets its height before the
    // workout does (`flex-grow`).
    <section
      className={cn(
        'flex flex-col max-md:max-h-max max-md:flex-[1000_1_0]',
        entries.length > 1 ? 'max-md:min-h-33' : 'max-md:min-h-24',
        headless && 'max-md:min-h-13',
        className
      )}
    >
      {!headless && (
        <LogHeading
          title={t.dashboard.overview.logged}
          earlier={{ count: above, onShow: showEarlier }}
        >
          {children}
        </LogHeading>
      )}
      <div
        ref={listRef}
        // The padding is room for the rows' tint.
        className={cn(
          'relative -mx-2 min-h-0 px-2 max-md:overflow-y-auto max-md:overscroll-contain',
          // Only as deep as the space above a row's text.
          above > 0 && 'max-md:[mask-image:linear-gradient(transparent,black_0.75rem)]'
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
    </section>
  )
}

/**
 * Keeps the newest entry in sight: the list opens at its end, and goes to an entry
 * that was added. It stays where the user scrolled it for anything else. Its height
 * is that of whole rows, so none is cut off under the heading, and `above` counts
 * the ones before them.
 */
function useNewestInSight(entries: DayEntry[]) {
  const listRef = useRef<HTMLDivElement>(null)
  const seen = useRef<ReadonlySet<string> | null>(null)
  /** Whether it shows its end. Kept, because a list that got lower no longer tells. */
  const atEnd = useRef(true)
  const [above, setAbove] = useState(0)

  const count = useCallback(() => {
    const list = listRef.current
    if (!list) return
    atEnd.current = list.scrollTop + list.clientHeight >= list.scrollHeight - 1
    const rows = [...list.children] as HTMLElement[]
    setAbove(rows.filter((row) => row.offsetTop < list.scrollTop - 1).length)
  }, [])

  const fit = useCallback(() => {
    const list = listRef.current
    if (!list) return
    const top = list.scrollTop
    list.style.maxHeight = ''
    if (list.scrollHeight > list.clientHeight) {
      const first = ([...list.children] as HTMLElement[]).find(
        (row) => list.scrollHeight - row.offsetTop <= list.clientHeight
      )
      if (first) list.style.maxHeight = `${list.scrollHeight - first.offsetTop}px`
    }
    list.scrollTop = atEnd.current ? list.scrollHeight - list.clientHeight : top
    count()
  }, [count])

  useLayoutEffect(() => {
    const list = listRef.current
    const before = seen.current
    seen.current = new Set(entries.map(({ log }) => log.id))
    if (!list) return
    fit()
    if (!before) list.scrollTop = list.scrollHeight - list.clientHeight
    else {
      // Only the list moves, never the page.
      const added = entries.findLastIndex(({ log }) => !before.has(log.id))
      const row = list.children[added]
      // Not its rectangle: that is a few pixels off while the row settles in.
      if (row instanceof HTMLElement) {
        const top = row.offsetTop
        const bottom = top + row.offsetHeight
        if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
        else if (top < list.scrollTop) list.scrollTop = top
      }
    }
    count()
  })
  const shown = entries.length > 0
  useEffect(() => {
    const list = listRef.current
    list?.addEventListener('scroll', count, { passive: true })
    // The workout above can change its height by itself, and so can the window.
    let frame = 0
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(fit)
          })
    for (const part of list?.closest('section')?.parentElement?.children ?? []) {
      observer?.observe(part)
    }
    return () => {
      list?.removeEventListener('scroll', count)
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [shown, count, fit])

  const showEarlier = () => {
    const list = listRef.current
    if (!list) return
    // One screenful back, onto a whole row.
    const rows = [...list.children] as HTMLElement[]
    const target = rows.find((row) => row.offsetTop >= list.scrollTop - list.clientHeight)
    list.scrollTo({ top: target?.offsetTop ?? 0, behavior: 'smooth' })
  }
  return { listRef, above, showEarlier }
}
