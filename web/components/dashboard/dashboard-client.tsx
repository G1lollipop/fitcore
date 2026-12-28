'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { AppShell } from '@/components/layout/app-shell'
import { TodayOverview } from '@/components/dashboard/today-overview'
import { HomePlanSection } from '@/components/dashboard/home-plan-section'
import { WeeklyActivity } from '@/components/dashboard/weekly-activity'
import { CoachAskBar } from '@/components/dashboard/coach-ask-bar'
import { DayPanel } from '@/components/dashboard/day-panel'
import { TodayMeals } from '@/components/dashboard/today-meals'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { emptyDayLine } from '@/lib/metrics/day-headline'
import { LogHeading, TodayHeadline, TodayTitle } from '@/components/dashboard/today-headline'
import { PhotoMealPage } from '@/components/dashboard/photo-meal-page'
import { TypedMealPage } from '@/components/dashboard/typed-meal-page'
import { StoredMealPage } from '@/components/dashboard/stored-meal-page'
import { PhotoRows } from '@/components/dashboard/photo-rows'
import { QuickLogResultPanel } from '@/components/dashboard/quick-log-result'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { useOpenQuickLogs } from '@/hooks/use-open-quick-logs'
import { useRecordVisit } from '@/hooks/use-record-visit'
import { useMoveEntries } from '@/hooks/use-move-entries'
import { mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import { EmptyDayHeading, LoggedTodayLine } from '@/components/dashboard/logged-today-line'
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
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import { pastDayHint } from '@/lib/utils/past-day'
import { pageIsFree } from '@/lib/utils/page-free'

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

/** As long as `animate-arrive` in app/globals.css. */
const ARRIVE_MS = 500

/** What a photo or one typed line became, for a page of its own. */
interface MealResult {
  sentence: string
  ids: string[]
  photo?: PhotoResult
  open: boolean
}

const onPhone = () => !!window.matchMedia?.('(max-width: 767px)').matches

/** On phones three entries need more room than the result panel has. */
const needsPage = (items: readonly unknown[]) => items.length > 2 && onPhone()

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
  const { visits, openRecord, changeNav } = useRecordVisit(setActiveNav)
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

  useOpenQuickLogs(userId)

  const displayName = userName || t.greeting.defaultUserName

  const { toast } = useToast()
  const { applyDietLog } = useDashboardActions()
  const { addPendingFood } = useHistoryActions()

  // The last Quick Log, shown for checking, and every entry the AI
  // estimated this session that has not been checked. Neither is stored: after a reload
  // the entries are ordinary ones.
  const [lastLog, setLastLog] = useState<{ sentence: string; ids: string[] } | null>(null)
  // Meals with a page, for as long as the app is open: a tap on the entry, on Today or on
  // phones in Record, opens it again.
  const [mealPages, setMealPages] = useState<MealResult[]>([])
  const showMeal = useCallback(
    (id: string, open: boolean) =>
      setMealPages((prev) => prev.map((meal) => (meal.ids[0] === id ? { ...meal, open } : meal))),
    []
  )
  const openMeal = useCallback((id: string) => showMeal(id, true), [showMeal])
  /** One from before the app was opened, whose foods were stored with it. */
  const [earlierMeal, setEarlierMeal] = useState<string | null>(null)
  const [markedIds, setMarkedIds] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<DayEntry | null>(null)
  const [byHand, setByHand] = useState(false)
  const edit = (entry: DayEntry, startByHand = false) => {
    setByHand(startByHand)
    setEditing(entry)
  }
  /** The page of one of these meals. False if the entry has none. */
  const openMealPage = ({ log }: DayEntry) => {
    const meal = mealPages.find(({ ids }) => ids.includes(log.id))
    if (meal) showMeal(meal.ids[0]!, true)
    return !!meal
  }
  /** From the day's list. */
  const openEntry = (entry: DayEntry) => {
    if (openMealPage(entry)) return
    if (entry.kind === 'food' && entry.log.meal) setEarlierMeal(entry.log.id)
    else edit(entry)
  }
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
    (sentence: string, items: QuickLogResult[], writing = false) => {
      const ids = items.map((item) => item.id)
      if (needsPage(items)) {
        const open = pageIsFree(writing)
        setLastLog(null)
        setMealPages((prev) => [...prev, { sentence, ids, open }])
        if (!open) {
          toast({
            title: t.logForm.photo.logged,
            description: sentence,
            action: (
              <ToastAction
                altText={t.logForm.photo.check.openAria(sentence)}
                onClick={() => showMeal(ids[0]!, true)}
              >
                {t.logForm.photo.check.open}
              </ToastAction>
            ),
          })
        }
      } else setLastLog({ sentence, ids })
      mark(ids)
    },
    [mark, showMeal, toast, t]
  )

  const shownDate = dashboardData?.today ? dashboardData.date : null
  const onToday = activeNav === 'dashboard'
  const handlePhotoSaved = useCallback(
    (log: DietLogItem, photo?: PhotoResult, inSight = true) => {
      // An unsure meal can be saved after midnight, for the day of its photo.
      const date = toLocalDateStr(new Date(log.logged_at))
      if (shownDate === date) applyDietLog(log)
      addPendingFood(date, log)
      handleLogged(date)
      if (!photo) return false
      const open = inSight && onToday && shownDate === date
      setMealPages((prev) => [...prev, { sentence: photo.caption, ids: [log.id], photo, open }])
      mark([log.id])
      return open
    },
    [shownDate, onToday, applyDietLog, addPendingFood, handleLogged, mark]
  )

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
  const problem = !goals
    ? t.common.loadFailed.targets
    : isError ||
        failed.includes('today') ||
        failed.includes('goals') ||
        (planFailed && dashboardData?.todayWorkout)
      ? t.common.loadFailed.stale
      : null
  const retry = () => void refetch()
  // Read back from today's logs, so an edit or delete anywhere shows here too.
  const byId = useMemo(() => {
    const byId = new Map<string, DayEntry>()
    for (const log of today?.diet_logs ?? []) byId.set(log.id, { kind: 'food', log })
    for (const log of today?.workout_logs ?? []) byId.set(log.id, { kind: 'workout', log })
    return byId
  }, [today])
  const resultEntries = useMemo(
    () => (lastLog?.ids ?? []).flatMap((id) => byId.get(id) ?? []),
    [lastLog, byId]
  )
  const showResult = lastLog !== null && resultEntries.length > 0
  const resultIds = useMemo(
    () => new Set(resultEntries.map((entry) => entry.log.id)),
    [resultEntries]
  )
  // A result takes the place of Start on wide screens, and of the day's line on phones: a
  // tap already on its way there must not land in it. Only as it comes, not again when the
  // page is shown after Record.
  const resultId = showResult ? lastLog.ids[0] : undefined
  const [arrivedId, setArrivedId] = useState<string>()
  useEffect(() => {
    if (!resultId) return
    const timer = setTimeout(() => setArrivedId(resultId), ARRIVE_MS)
    return () => clearTimeout(timer)
  }, [resultId])
  const arriving = resultId !== arrivedId && 'animate-arrive'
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

  const meals = today && today.diet_logs.length > 0 && (
    <TodayMeals
      userId={userId}
      dietLogs={today.diet_logs}
      markedIds={markedIds}
      onDietChanged={handleEdited}
    />
  )
  // Record scrolls as one long page; the next tab starts at its top.
  useLayoutEffect(() => {
    if (window.scrollY > 0) window.scrollTo(0, 0)
  }, [activeNav])

  const emptyDay = emptyDayLine(useNowMinutes())
  const headline = {
    entryCount,
    calories: today?.total_calories ?? 0,
    calorieGoal: goals?.target_calories ?? 0,
    protein: today?.total_protein ?? 0,
    proteinGoal: goals?.target_protein ?? 0,
  }

  return (
    <AppShell
      units={dashboardData?.units}
      activeNav={activeNav}
      onNavChange={changeNav}
      phoneTitle={activeNav === 'dashboard' ? <TodayTitle {...headline} /> : undefined}
      userName={displayName}
      userId={userId}
      onQuickLogged={handleLogged}
      onQuickLogSaved={handleQuickLogSaved}
      overlay={
        <>
          <AIChatWidget userId={userId} />
          <MealPhotoUpload onSaved={handlePhotoSaved} onOpen={openMeal} onToday={onToday} />
        </>
      }
    >
      {/* Phone: one screen. Today's workout is on top, then one line for what is logged, and
          at the bottom, in thumb reach, the panel with the total and the log bar; `order`
          puts it there. What a log becomes takes the place of the line, so that nothing
          above it moves. From md the panel follows the date, and from lg it stands at the
          left. A phone held sideways gets the panel first too, with the log bar on top of it. Where the
          browser can (`reading-flow`), Tab and screen readers follow the order in sight. */}
      <TabPanel
        active={activeNav === 'dashboard'}
        className="relative flex min-h-(--page-h) flex-col max-wide:[reading-flow:flex-visual] md:min-h-0 wide:min-h-[calc(100dvh-7.5rem)] wide:pl-[calc(26rem+3rem)] wider:pl-[calc(30rem+4rem)]"
      >
        <TodayHeadline
          {...headline}
          // Phones have it in the top bar.
          className="shrink-0 max-md:hidden"
        />

        {today && problem && (
          <LoadFailed
            message={problem}
            onRetry={retry}
            retrying={retrying}
            className="mb-2 shrink-0"
          />
        )}

        <DayPanel
          today={today ?? null}
          compact={showResult}
          // The offer to move an entry needs a line more.
          barOnly={showResult && pastDayHint(lastLog.sentence) !== null}
          goals={goals ?? null}
          onTargetsSaved={handleTargetsSaved}
          className="max-md:order-4 max-md:mt-3 short-phone:mt-2 sideways:order-none! md:mt-4 wide:absolute wide:inset-y-0 wide:left-0 wide:mt-0 wide:w-[26rem] wider:w-[30rem]"
        >
          <HomeLogBar
            userId={userId}
            onLogged={handleLogged}
            // While the day cannot be shown, the bar itself has to confirm the entry.
            onSaved={today ? handleQuickLogSaved : undefined}
            showExamples={!!today && entryCount === 0}
            firstLog={isNew}
            className={cn(
              'shrink-0 max-md:pb-2 sideways:order-first',
              // Phones have no room for the one-tap foods beside a result.
              showResult && 'max-md:[&>[role=group]]:hidden'
            )}
          />
        </DayPanel>

        {/* Today's workout, or a way to a plan. */}
        <HomePlanSection
          info={dashboardData?.todayWorkout ?? null}
          onRetry={planFailed ? retry : undefined}
          retrying={retrying}
          // Also until it is known, so the prompt never shows and goes away again.
          quiet={isNew || (maybeNew && earlierLogs === 'loading')}
          roomy={!!today && entryCount === 0}
          currentPlan={dashboardData?.currentPlan}
          todayWorkoutLogs={today?.workout_logs}
          userId={userId}
          onLogged={refreshToday}
          onEdited={handleEdited}
          onEditDetails={(log) => edit({ kind: 'workout', log })}
          className={cn(
            'max-md:order-1 md:mt-8 wide:mt-3',
            // A result is what to look at now.
            showResult && 'md:order-1'
          )}
        />

        {showResult && (
          <>
            <LogHeading
              key={`title-${lastLog.ids[0]}`}
              title={t.dashboard.result.title}
              className={cn('max-md:order-2 max-md:mt-auto md:mt-6 wide:mt-3', arriving)}
            >
              {meals}
            </LogHeading>
            <QuickLogResultPanel
              // Portions belong to one result.
              key={lastLog.ids[0]}
              sentence={lastLog.sentence}
              entries={resultEntries}
              date={dashboardData?.date ?? getTodayDate()}
              onMove={moveToDayBefore}
              moving={moving}
              markedIds={markedIds}
              onEdit={edit}
              onDone={() => {
                // Only what the panel shows: one deleted before was not checked,
                // and its own Undo may still bring it back.
                unmark([...resultIds])
                setLastLog(null)
              }}
              onChanged={handleLogged}
              className={cn(
                'max-md:order-2 md:mt-2',
                // As tall as it needs, up to the room there is.
                'max-md:max-h-max max-md:min-h-28 max-md:flex-[1_1_0]',
                arriving
              )}
            />
          </>
        )}

        {!today ? (
          <div className="mt-4 max-md:order-3 max-md:mt-auto max-md:pt-4 md:mt-8">
            <LogHeading title={t.common.loadFailed.today} />
            <LoadFailed
              message={t.common.loadFailed.todaySafe}
              onRetry={retry}
              retrying={retrying}
            />
          </div>
        ) : (
          <>
            {entryCount === 0 && (
              <EmptyDayHeading
                title={emptyDay}
                className="max-md:order-3 max-md:mt-auto max-md:pt-3 md:mt-8"
              />
            )}
            {!showResult && entryCount > 0 && (
              <LoggedTodayLine
                entries={mergeEntries(today.diet_logs, today.workout_logs)}
                onOpen={openRecord}
                className="order-3 mt-auto"
              />
            )}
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
              onEdit={openEntry}
              headless={showResult || entryCount === 0}
              className={cn('max-md:hidden', showResult ? 'md:mt-3' : 'md:mt-8')}
            >
              {meals}
            </TodayOverview>
          </>
        )}

        <PhotoRows className={cn('max-md:order-3 md:mt-2', !showResult && 'max-md:mt-auto')} />

        {/* Secondary, so not on phones: Record has the week, and Coach is a tab. */}
        <aside
          className={cn(
            'mt-10 hidden gap-x-10 gap-y-8 md:grid md:grid-cols-2',
            showResult && 'md:order-1'
          )}
        >
          <WeeklyActivity
            data={dashboardData?.weeklyTrend}
            onRetry={!dashboardData || failed.includes('week') ? retry : undefined}
            retrying={retrying}
          />
          <CoachAskBar />
        </aside>

        {mealPages.map((meal) => {
          const id = meal.ids[0]!
          const entries = meal.ids.flatMap((one) => byId.get(one) ?? [])
          const close = () => showMeal(id, false)
          const shared = {
            open: meal.open,
            date: dashboardData?.date ?? getTodayDate(),
            onMove: moveToDayBefore,
            moving,
            onChanged: handleLogged,
            onClose: close,
            onDone: () => {
              unmark(entries.map((entry) => entry.log.id))
              close()
            },
          }
          if (!meal.photo) {
            return (
              <TypedMealPage
                key={id}
                {...shared}
                userId={userId}
                sentence={meal.sentence}
                ids={meal.ids}
                entries={entries}
                markedIds={markedIds}
                onEdit={edit}
              />
            )
          }
          const [entry] = entries
          const { open, onClose, onDone, ...stored } = shared
          return (
            <PhotoMealPage
              key={id}
              open={open}
              photo={meal.photo}
              log={entry?.kind === 'food' ? entry.log : undefined}
              marked={markedIds.has(id)}
              onClose={onClose}
              onDone={onDone}
              onEditNumbers={() => entry && edit(entry, true)}
              onReread={({ food_name: foodName, parts, fromLabel, notes }) => {
                // New numbers, which nobody has checked.
                mark([id])
                setMealPages((prev) =>
                  prev.map((one) =>
                    one.ids[0] === id
                      ? { ...one, photo: { ...meal.photo!, foodName, parts, fromLabel, notes } }
                      : one
                  )
                )
              }}
              stored={{ ...stored, onEditTime: () => entry && edit(entry) }}
            />
          )
        })}

        {earlierMeal && (
          <StoredMealPage
            key={earlierMeal}
            log={today?.diet_logs.find((log) => log.id === earlierMeal)}
            date={dashboardData?.date ?? getTodayDate()}
            marked={markedIds.has(earlierMeal)}
            onClose={() => setEarlierMeal(null)}
            onChecked={() => unmark([earlierMeal])}
            onEdit={(log, startByHand) => edit({ kind: 'food', log }, startByHand)}
            onChanged={handleLogged}
          />
        )}

        <DietLogEditDialog
          startByHand={byHand}
          quiet={!!earlierMeal || mealPages.some((meal) => meal.open)}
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
          todayVisits={visits}
          onOpenToday={(entry) => onPhone() && byId.has(entry.log.id) && openMealPage(entry)}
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
