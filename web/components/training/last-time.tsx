'use client'

import { useT } from '@/lib/i18n/provider'
import { describeSets, type ExerciseHistory } from '@/lib/metrics/training-history'
import { useGymUnit } from '@/components/units/units-context'
import { formatCalendarDate } from '@/lib/utils/date'

interface LastTimeProps {
  /** `undefined`: this exercise has not been done before. */
  history?: ExerciseHistory
  today: string
  loading: boolean
  failed: boolean
  onRetry: () => void
}

/** What was lifted last time, under the exercise's name. Nothing for a new exercise. */
export function LastTime({ history, today, loading, failed, onRetry }: LastTimeProps) {
  const t = useT()
  const gym = useGymUnit()

  if (history) {
    const { lastDate, lastSets } = history
    const day =
      lastDate === today
        ? t.trainingHistory.earlierToday
        : formatCalendarDate(lastDate, t.common.locale, {
            month: 'short',
            day: 'numeric',
            // Only once it is needed to tell the day apart.
            year: lastDate.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
          })
    return (
      <p className="line-clamp-2 min-h-5 text-sm text-muted-foreground">
        {t.trainingHistory.lastTime(day)}{' '}
        <span className="font-bold text-foreground">{describeSets(lastSets, gym)}</span>
      </p>
    )
  }
  // Keeps the line's place, so the form does not move when the answer comes.
  if (loading) return <p aria-hidden className="min-h-5" />
  if (!failed) return null
  return (
    <p className="flex min-h-5 items-center gap-2 text-sm text-muted-foreground">
      {t.trainingHistory.loadFailed}
      <button
        type="button"
        onClick={onRetry}
        // Full touch height without pushing the form down.
        className="-my-3 h-11 px-1 font-bold text-foreground underline underline-offset-4"
      >
        {t.common.tryAgain}
      </button>
    </p>
  )
}
