'use client'

import { useQuery } from '@tanstack/react-query'
import type { DietLogItem } from '@/app/actions/types'
import { MealTimeline } from '@/components/nutrition/meal-timeline'
import type { EntryDays } from '@/components/log-form/when-fields'
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { useT } from '@/lib/i18n/provider'
import { nutritionKey } from '@/lib/queries/history'
import { readNutritionDay } from '@/lib/queries/history-reads'
import { getTodayDate } from '@/lib/utils/date'

interface TodayDietDetailsProps {
  userId?: string
  /** Entries the AI estimated that the user has not checked yet. */
  markedIds?: ReadonlySet<string>
  /** Refresh the dashboard after an edit here, which brings this list with it. */
  onDietChanged?: (saved?: DietLogItem, days?: EntryDays) => void
}

/**
 * "Today's meals" list shown in the sheet the home overview card opens; the
 * sheet does the scrolling. Reads the day nutrition query (`['nutrition', today]` +
 * `readNutritionDay`), which the logging surfaces patch optimistically, and
 * renders the editable <MealTimeline>. After an edit or delete the parent reads
 * the dashboard again, which also updates this query.
 */
export function TodayDietDetails({ userId, markedIds, onDietChanged }: TodayDietDetailsProps) {
  const t = useT()
  const today = getTodayDate()

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: nutritionKey(today),
    queryFn: () => readNutritionDay(today),
    enabled: !!userId,
  })

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    )
  }

  return (
    <>
      {isError && (
        <LoadFailed
          message={data ? t.common.loadFailed.stale : t.common.loadFailed.meals}
          onRetry={() => void refetch()}
          retrying={isFetching}
          className="pb-4"
        />
      )}
      {(data || !isError) && (
        <MealTimeline
          logs={data?.dietLogs ?? []}
          dateStr={today}
          userId={userId}
          markedIds={markedIds}
          onChange={onDietChanged}
        />
      )}
    </>
  )
}
