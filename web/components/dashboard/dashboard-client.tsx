'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { AppShell } from '@/components/layout/app-shell'
import { TodayOverview } from '@/components/dashboard/today-overview'
import { HomePlanSection } from '@/components/dashboard/home-plan-section'
import { WeeklyActivity } from '@/components/dashboard/weekly-activity'
import { CoachAskBar } from '@/components/dashboard/coach-ask-bar'
import { DayPanel } from '@/components/dashboard/day-panel'
import { TodayMeals } from '@/components/dashboard/today-meals'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { TodayHeadline } from '@/components/dashboard/today-headline'
import { QuickLogResultPanel } from '@/components/dashboard/quick-log-result'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { useMoveEntries } from '@/hooks/use-move-entries'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'
import type { EntryDays } from '@/components/log-form/when-fields'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { HistoryCenter } from '@/components/history/history-center'
import { LoadFailed } from '@/components/ui/load-failed'
import { useDashboardActions, useDashboardData } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { useEarlierLogs } from '@/lib/queries/earlier-logs'
import { useLogChanges } from '@/lib/queries/log-changes'
import type { DashboardData, DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { getTodayDate } from '@/lib/utils/date'

/**
 * AI chat is opened on demand — defer its bundle until after first paint.
 * `ssr: false` is safe here because the widget itself only renders inside
 * the launcher button until the user clicks it.
 */
const AIChatWidget = dynamic(
  () => import('@/components/ai-chat/ai-chat-widget').then((m) => m.AIChatWidget),
  { ssr: false }
)

/**
 * Meal-photo upload — opened from the camera button in the home Quick Log bar;
 * runs Gemini vision to estimate macros and saves to today's diet log, asking
 * first when the estimate is doubtful. Lazy because the dialog + image-compress
 * code is only needed once a photo is picked.
 */
const MealPhotoUpload = dynamic(
  () => import('@/components/log-form/meal-photo-upload').then((m) => m.MealPhotoUpload),
  { ssr: false }
)

interface DashboardClientProps {
  userId: string
  userName: string
  /** Server-fetched dashboard payload; seeds first paint without a round-trip. */
  initialDashboardData: DashboardData | null
}

/**
 * Interactive client shell for the home experience.
 *
 * Data fetching and auth happen in the server component (`app/page.tsx`); this
 * component owns only client-side concerns: nav switching and keeping the
 * cached data current after a change.
 */
export function DashboardClient({ userId, userName, initialDashboardData }: DashboardClientProps) {
  const t = useT()
  const [activeNav, setActiveNav] = useState('dashboard')
  // Dashboard payload now lives in the React Query cache (seeded with the
  // server-fetched data). Logging surfaces patch this cache optimistically,
  // so the totals update instantly without a blocking full refetch.
  const {
    data: dashboardData,
    isError,
    isFetching: retrying,
    refetch,
  } = useDashboardData(initialDashboardData, userId)
  const { refreshToday, handleLogged, handleDayChanged, handleTargetsSaved } = useLogChanges()

  const displayName = userName || t.greeting.defaultUserName

  const { applyDietLog } = useDashboardActions()
  const { addPendingFood } = useHistoryActions()

  // The last Quick Log or meal photo, shown for checking, and every entry the AI
  // estimated this session that has not been checked. Neither is stored: after a reload
  // the entries are ordinary ones.
  const [lastLog, setLastLog] = useState<{
    sentence: string
    ids: string[]
    photo?: PhotoResult
  } | null>(null)
  const [markedIds, setMarkedIds] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<DayEntry | null>(null)
  const { deleteEntry, confirmDialog } = useDeleteEntry(userId)
  const { moveToDayBefore, moving } = useMoveEntries()
  // The mark stays on a deleted entry's id, so that Undo brings it back unchecked.
  const deleteEditing = () => {
    if (editing && dashboardData) deleteEntry(editing, dashboardData.date, () => setEditing(null))
  }

  const mark = useCallback((ids: string[]) => {
    setMarkedIds((prev) => new Set([...prev, ...ids]))
  }, [])

  const handleQuickLogSaved = useCallback(
    (sentence: string, items: QuickLogResult[]) => {
      const ids = items.map((item) => item.id)
      setLastLog({ sentence, ids })
      mark(ids)
    },
    [mark]
  )

  const shownDate = dashboardData?.today ? dashboardData.date : null
  const onToday = activeNav === 'dashboard'
  const handlePhotoSaved = useCallback(
    (log: DietLogItem, photo?: PhotoResult) => {
      const date = getTodayDate()
      if (shownDate === date) applyDietLog(log)
      addPendingFood(date, log)
      handleLogged(date)
      if (!photo) return false
      setLastLog({ sentence: photo.caption, ids: [log.id], photo })
      setMarkedIds((prev) => new Set([...prev, log.id]))
      return onToday && shownDate === date
    },
    [shownDate, onToday, applyDietLog, addPendingFood, handleLogged]
  )

  // The panel's photo lives as long as the panel's content.
  const previewUrl = lastLog?.photo?.previewUrl
  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const unmark = useCallback((ids: string[]) => {
    setMarkedIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
  }, [])

  const today = dashboardData?.today
  const goals = dashboardData?.goals
  // A part that could not be read is missing here, or is what an earlier read
  // found. Either way say so: it must not pass for an empty day, for the
  // user's own targets, or for having no plan.
  const failed = dashboardData?.failed ?? []
  const planFailed = !dashboardData || failed.includes('plan')
  const problem = !today
    ? t.common.loadFailed.todaySafe
    : !goals
      ? t.common.loadFailed.targets
      : isError ||
          failed.includes('today') ||
          failed.includes('goals') ||
          (planFailed && dashboardData?.todayWorkout)
        ? t.common.loadFailed.stale
        : null
  const retry = () => void refetch()
  // Read back from today's logs, so an edit or delete anywhere shows here too.
  const resultEntries = useMemo(() => {
    const byId = new Map<string, DayEntry>()
    for (const log of today?.diet_logs ?? []) byId.set(log.id, { kind: 'food', log })
    for (const log of today?.workout_logs ?? []) byId.set(log.id, { kind: 'workout', log })
    return (lastLog?.ids ?? []).flatMap((id) => byId.get(id) ?? [])
  }, [lastLog, today])
  const showResult = lastLog !== null && resultEntries.length > 0
  const resultIds = useMemo(
    () => new Set(resultEntries.map((entry) => entry.log.id)),
    [resultEntries]
  )
  // Several results need the room of the day's list, which is one tap away.
  const longResult = showResult && resultEntries.length > 2
  const entryCount = (today?.diet_logs.length ?? 0) + (today?.workout_logs.length ?? 0)

  // Someone new: no plan and nothing logged, now or in the week before. The log
  // bar then leads. A read that failed is not an empty one, so it never counts.
  const earlierLogs = useEarlierLogs()
  const maybeNew =
    !!today &&
    entryCount === 0 &&
    !isError &&
    failed.length === 0 &&
    !dashboardData?.todayWorkout &&
    !dashboardData?.currentPlan
  const isNew = maybeNew && earlierLogs === 'none'

  /**
   * An entry was edited: `saved` is what it is now, and `days` where it was and is.
   * Without `saved` nobody knows whether it was stored.
   */
  const handleEdited = (saved?: DietLogItem | WorkoutLogItem, days?: EntryDays) => {
    if (saved) unmark([saved.id])
    handleDayChanged({
      date: days?.from ?? dashboardData?.date ?? getTodayDate(),
      kind: !saved ? 'both' : 'food_name' in saved ? 'food' : 'workout',
      patched: false,
      edited: saved,
      movedTo: days?.to,
      tried: days?.tried,
    })
  }

  return (
    <AppShell
      units={dashboardData?.units}
      activeNav={activeNav}
      onNavChange={setActiveNav}
      userName={displayName}
      userId={userId}
      onQuickLogged={handleLogged}
      onQuickLogSaved={handleQuickLogSaved}
      overlay={
        <>
          <AIChatWidget userId={userId} />
          <MealPhotoUpload userId={userId} onSaved={handlePhotoSaved} />
        </>
      }
    >
      {/* Phone: one screen. The day's list is on top and the panel with the total and
          the log bar at the bottom, in thumb reach; `order` puts it there. From md it
          follows the date, and from lg it stands at the left while the rest scrolls. */}
      <TabPanel
        active={activeNav === 'dashboard'}
        className="relative flex min-h-(--page-h) flex-col md:min-h-0 lg:min-h-[calc(100dvh-7.5rem)] lg:pl-[calc(26rem+3rem)] xl:pl-[calc(30rem+4rem)]"
      >
        <TodayHeadline
          problem={!today ? t.common.loadFailed.today : undefined}
          result={showResult ? t.dashboard.result.title : undefined}
          entryCount={entryCount}
          calories={today?.total_calories ?? 0}
          calorieGoal={goals?.target_calories ?? 0}
          protein={today?.total_protein ?? 0}
          proteinGoal={goals?.target_protein ?? 0}
          className="shrink-0"
        >
          {today && today.diet_logs.length > 0 && (
            <TodayMeals
              userId={userId}
              dietLogs={today.diet_logs}
              markedIds={markedIds}
              onDietChanged={handleEdited}
            />
          )}
        </TodayHeadline>

        {problem && (
          <LoadFailed
            message={problem}
            onRetry={retry}
            retrying={retrying}
            // Without the day's list, this takes its place above the thumb zone.
            className={cn('mt-3 short-phone:mt-1.5', !today && 'items-start max-md:flex-1')}
          />
        )}

        <DayPanel
          today={today ?? null}
          compact={showResult}
          goals={goals ?? null}
          onTargetsSaved={handleTargetsSaved}
          className="max-md:order-3 max-md:mt-2 md:mt-4 lg:absolute lg:inset-y-0 lg:left-0 lg:mt-0 lg:w-[26rem] xl:w-[30rem]"
        >
          <HomeLogBar
            userId={userId}
            onLogged={handleLogged}
            // While the day cannot be shown, the bar itself has to confirm the entry.
            onSaved={today ? handleQuickLogSaved : undefined}
            showExamples={!!today && entryCount === 0}
            firstLog={isNew}
            // The list is not on every screen while a result is shown.
            pendingInList={!!today && !showResult}
            // On a phone too small for the page it stays above the tab bar, in reach,
            // and the page scrolls behind it.
            className={cn(
              'shrink-0 max-md:sticky max-md:bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] max-md:z-10 max-md:bg-panel max-md:pb-2',
              // A small phone has no room for the one-tap foods beside a result.
              showResult && 'short-phone:[&>[role=group]]:hidden'
            )}
          />
        </DayPanel>

        {showResult && (
          <QuickLogResultPanel
            // Portions belong to one result.
            key={lastLog.ids[0]}
            sentence={lastLog.sentence}
            photo={lastLog.photo}
            entries={resultEntries}
            date={dashboardData?.date ?? getTodayDate()}
            onMove={moveToDayBefore}
            moving={moving}
            markedIds={markedIds}
            onEdit={setEditing}
            onDone={() => {
              // Only what the panel shows: one deleted before was not checked,
              // and its own Undo may still bring it back.
              unmark([...resultIds])
              setLastLog(null)
            }}
            onChanged={handleLogged}
            className={cn(
              'max-md:order-1 max-md:mt-2 md:mt-6',
              longResult && 'max-md:flex-[1000_1_auto]'
            )}
          />
        )}

        {today && (
          <TodayOverview
            userId={userId}
            date={dashboardData?.date}
            dietLogs={today.diet_logs}
            workoutLogs={today.workout_logs}
            goals={
              goals
                ? {
                    calories: goals.target_calories,
                    protein: goals.target_protein,
                    carbs: goals.target_carbs,
                    fat: goals.target_fat,
                  }
                : null
            }
            markedIds={markedIds}
            resultIds={resultIds}
            onEdit={setEditing}
            className={cn(
              'max-md:order-1 md:mt-3',
              // The result needs the room; the rest of the day is one tap away.
              longResult ? 'max-md:hidden' : showResult && 'max-md:mt-3 short-phone:hidden'
            )}
          />
        )}

        <aside className="contents md:mt-8 md:grid md:grid-cols-2 md:gap-x-10 md:gap-y-8">
          {/* Today's slice of the active plan, or a way to create one. */}
          <HomePlanSection
            info={dashboardData?.todayWorkout ?? null}
            onRetry={planFailed ? retry : undefined}
            retrying={retrying}
            // Also until it is known, so the prompt never shows and goes away again.
            quiet={isNew || (maybeNew && earlierLogs === 'loading')}
            currentPlan={dashboardData?.currentPlan}
            todayWorkoutLogs={today?.workout_logs}
            userId={userId}
            onLogged={refreshToday}
            className={cn('shrink-0 max-md:order-2 max-md:mt-2', showResult && 'max-md:hidden')}
          />
          {/* Secondary, so not on phones: Record has the week, and Coach is a tab. */}
          <WeeklyActivity
            data={dashboardData?.weeklyTrend}
            onRetry={!dashboardData || failed.includes('week') ? retry : undefined}
            retrying={retrying}
            className="max-md:hidden"
          />
          <CoachAskBar className="max-md:hidden md:col-span-2" />
        </aside>

        <DietLogEditDialog
          log={editing?.kind === 'food' ? editing.log : null}
          marked={!!editing && markedIds.has(editing.log.id)}
          dateStr={dashboardData?.date}
          onClose={() => setEditing(null)}
          onSuccess={handleEdited}
          onUnconfirmed={(days) => handleEdited(undefined, days)}
          onDelete={deleteEditing}
        />
        <WorkoutLogEditDialog
          log={editing?.kind === 'workout' ? editing.log : null}
          dateStr={dashboardData?.date}
          onClose={() => setEditing(null)}
          onSuccess={handleEdited}
          onUnconfirmed={(days) => handleEdited(undefined, days)}
          onDelete={deleteEditing}
        />
        {confirmDialog}
      </TabPanel>

      <TabPanel active={activeNav === 'nutrition'} prefetch>
        <HistoryCenter
          userId={userId}
          onDayChanged={handleDayChanged}
          visible={activeNav === 'nutrition'}
          markedIds={markedIds}
          onEstimated={mark}
          onChecked={(id) => unmark([id])}
        />
      </TabPanel>
    </AppShell>
  )
}

/**
 * Keep-alive tab wrapper.
 *
 * Mounts a tab's subtree the first time it becomes active, then keeps it in
 * the DOM (toggling the `hidden` attribute) instead of unmounting it. This is
 * what makes re-visiting a tab instant: no remount, no `useEffect` refetch, no
 * skeleton flash, and per-tab state (selected date/month, scroll, etc.) is
 * preserved across nav switches.
 *
 * Inactive panels render `hidden` → `display:none`, so they're out of the
 * layout and the accessibility tree. Tailwind's `space-y-*` selectors use
 * `:not([hidden])`, so a hidden sibling never injects stray margins.
 */
function TabPanel({
  active,
  prefetch = false,
  className,
  children,
}: {
  active: boolean
  /**
   * Mount this panel eagerly (hidden) at startup instead of waiting for the
   * first activation, so its data-loading effects run in the background right
   * after login and the tab is instant to open. Used for nutrition/training.
   */
  prefetch?: boolean
  className?: string
  children: ReactNode
}) {
  // Latches to true on first activation (or immediately when prefetch is set)
  // and stays mounted thereafter, so re-visiting a tab is instant (no remount /
  // refetch / skeleton flash). Uses React's "adjust state during render" pattern
  // instead of an effect.
  const [everActive, setEverActive] = useState(active || prefetch)
  if (active && !everActive) setEverActive(true)

  if (!everActive) return null

  return (
    <div hidden={!active} className={active ? className : undefined}>
      {children}
    </div>
  )
}
