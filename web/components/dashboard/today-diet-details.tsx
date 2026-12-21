'use client'

import { useQuery } from '@tanstack/react-query'
import { getNutritionByDate } from '@/app/actions/history'
import { MealTimeline } from '@/components/nutrition/meal-timeline'
import { Skeleton } from '@/components/ui/skeleton'
import { nutritionKey } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'

interface TodayDietDetailsProps {
  userId?: string
  /** Refresh the dashboard after an edit here, which brings this list with it. */
  onDietChanged?: () => void
}

/**
 * "Today's meals" list shown in the sheet the home overview card opens; the
 * sheet does the scrolling. Reads the day nutrition query (`['nutrition', today]` +
 * `getNutritionByDate`), which the logging surfaces patch optimistically, and
 * renders the editable <MealTimeline>. After an edit or delete the parent reads
 * the dashboard again, which also updates this query.
 */
export function TodayDietDetails({ userId, onDietChanged }: TodayDietDetailsProps) {
  const today = getTodayDate()

  const { data, isLoading } = useQuery({
    queryKey: nutritionKey(today),
    queryFn: () => getNutritionByDate(today),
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
    <MealTimeline
      logs={data?.dietLogs ?? []}
      userId={userId}
      onChange={onDietChanged}
    />
  )
}
