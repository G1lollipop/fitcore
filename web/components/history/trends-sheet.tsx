'use client'

import { useState } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { NutritionDayData } from '@/app/actions/history'
import type { WorkoutLogItem } from '@/app/actions/types'
import { ChoiceRow } from '@/components/ui/field'
import { LoadFailed } from '@/components/ui/load-failed'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useT } from '@/lib/i18n/provider'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { buildWeek } from '@/lib/metrics/week'
import { recapText } from '@/lib/metrics/weekly-recap'
import { recordOlderDays } from '@/lib/queries/history-reads'
import { isOutOfDate, isUnread } from '@/lib/queries/read-state'
import { useProgress } from '@/lib/queries/training-history'
import { useGymUnit } from '@/components/units/units-context'
import { cn } from '@/lib/utils'
import { formatCalendarDate } from '@/lib/utils/date'
import { StrengthLines } from './strength-lines'
import { TrendCharts } from './trend-charts'

/** For targets that could not be read: the charts then draw no goal. */
const NO_GOALS: NutritionGoals = { calories: 0, protein: 0, carbs: 0, fat: 0 }

type Range = '7' | '30'

interface TrendsProps {
  userId?: string
  today: string
  /** The week Record already holds. */
  food: UseQueryResult<Record<string, NutritionDayData>>
  workouts: UseQueryResult<Record<string, WorkoutLogItem[]>>
}

/** Read again whatever did not arrive, and nothing else. */
const readAgain = (queries: Pick<UseQueryResult, 'isError' | 'isPaused' | 'refetch'>[]) => {
  for (const query of queries) if (query.isError || query.isPaused) void query.refetch()
}

function Trends({
  userId,
  today,
  food,
  workouts,
  range,
  onRange,
}: TrendsProps & { range: Range; onRange: (range: Range) => void }) {
  const t = useT()
  const gym = useGymUnit()
  const progress = useProgress(userId, today)

  // Read only once 30 days are chosen, and only the days the week does not hold.
  const month = range === '30'
  const older = recordOlderDays(today)
  const olderFood = useQuery({ ...older.food, enabled: !!userId && month })
  const olderWorkouts = useQuery({ ...older.workouts, enabled: !!userId && month })

  const weekReads = [food, workouts]
  const reads = month ? [...weekReads, olderFood, olderWorkouts] : weekReads
  const goals = food.data?.[today]?.goals
  const failure = weekReads.some(isUnread)
    ? t.common.loadFailed.week
    : reads.some(isUnread)
      ? t.progress.olderFailed
      : null
  const loaded = reads.every((query) => query.data !== undefined)
  const notice = reads.some(isOutOfDate)
    ? t.common.loadFailed.stale
    : loaded && !goals
      ? t.common.loadFailed.targets
      : null

  const shortDate = (date: string) =>
    formatCalendarDate(date, 'en-US', { month: 'short', day: 'numeric' })
  const { recap, strength } = progress.data ?? {}

  return (
    <div className="space-y-6">
      {recap ? (
        <section>
          <h3 className="text-sm text-muted-foreground">
            {t.progress.recapTitle(`${shortDate(recap.start)} to ${shortDate(recap.end)}`)}
          </h3>
          <p
            className={cn(
              'mt-0.5 leading-snug wrap-anywhere',
              recap.loggedDays ? 'text-[17px] font-bold' : 'text-[15px]'
            )}
          >
            {recapText(t, recap, gym)}
          </p>
          {isOutOfDate(progress) && (
            <LoadFailed
              message={t.common.loadFailed.stale}
              onRetry={() => readAgain([progress])}
              retrying={progress.isFetching && !progress.isPaused}
              className="mt-2"
            />
          )}
        </section>
      ) : isUnread(progress) ? (
        <LoadFailed message={t.progress.progressFailed} onRetry={() => readAgain([progress])} />
      ) : (
        <Skeleton className="h-16 w-full" />
      )}

      <div>
        <ChoiceRow
          label={t.progress.range}
          options={[
            { value: '7', label: t.progress.days(7) },
            { value: '30', label: t.progress.days(30) },
          ]}
          value={range}
          onChange={onRange}
        />
        <p className="mt-2 text-sm text-muted-foreground">{t.progress.averageRule}</p>
      </div>

      {failure ? (
        <LoadFailed message={failure} onRetry={() => readAgain(reads)} />
      ) : loaded ? (
        <>
          {notice && (
            <LoadFailed
              message={notice}
              onRetry={() => (goals ? readAgain(reads) : void food.refetch())}
              retrying={reads.some((query) => query.isFetching && !query.isPaused)}
            />
          )}
          <TrendCharts
            week={buildWeek(
              today,
              month ? { ...olderFood.data, ...food.data } : food.data,
              month ? { ...olderWorkouts.data, ...workouts.data } : workouts.data,
              Number(range)
            )}
            goals={goals ?? NO_GOALS}
          />
        </>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-12 w-3/5" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {strength && <StrengthLines lines={strength} />}
    </div>
  )
}

/** Record's trends: last week in a sentence, the daily charts and the strength lines. */
export function TrendsSheet({
  open,
  onOpenChange,
  ...trends
}: TrendsProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT()
  const [range, setRange] = useState<Range>('7')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" aria-describedby={undefined} className="h-[85dvh] rounded-t-2xl p-0">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="font-display text-xl font-extrabold">{t.history.trends}</SheetTitle>
        </SheetHeader>
        <SheetBody className="px-5 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <Trends {...trends} range={range} onRange={setRange} />
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
