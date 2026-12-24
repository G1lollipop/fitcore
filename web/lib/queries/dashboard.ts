'use client'

import { useCallback, useLayoutEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getDashboardData } from '@/app/actions/dashboard'
import type {
  DashboardData,
  DietLogItem,
  TodayStats,
  WeeklyTrendData,
  WorkoutLogItem,
} from '@/app/actions/types'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { useAppDay } from '@/hooks/use-app-day'
import type { PlanStructure } from '@/lib/plans/types'
import { hasLoggedDraft, moveTrainingDrafts } from '@/lib/utils/training-draft-day'
import { addDays, getTodayDate } from '@/lib/utils/date'
import { DASHBOARD_KEY } from './dashboard-key'
import { syncDay } from './history'
import { quickLogItemsToRows } from './quick-log-rows'

export { DASHBOARD_KEY }

/** `planDate`: the day the plan was read for, when that is not the payload's own. */
type CachedDashboard = DashboardData & { planDate?: string }

/**
 * Whether a workout from the shown plan, with logged sets, is unfinished. It may
 * still be kept under any day from the shown plan's up to `day`.
 */
function workoutUnfinished(data: CachedDashboard, day: string, userId?: string): boolean {
  const planId = data.todayWorkout?.plan?.id
  if (!userId || !planId) return false
  for (let date = data.planDate ?? data.date; date <= day; date = addDays(date, 1)) {
    if (hasLoggedDraft({ userId, planId, date })) return true
  }
  return false
}

/**
 * A part that could not be read again keeps what the page already had for the
 * same day; `failed` still names it. The plan of an earlier day is kept only
 * while a workout from it is unfinished: without a plan there is no way back to it.
 */
function keepLastRead(
  prev: CachedDashboard | null | undefined,
  next: DashboardData,
  userId?: string
): CachedDashboard {
  if (!next.failed?.length || !prev) return next
  const planDate = prev.planDate ?? prev.date
  const keepPlan =
    next.failed.includes('plan') &&
    (planDate === next.date || workoutUnfinished(prev, next.date, userId))
  const plan = keepPlan ? prev : next
  const planParts = {
    units: next.units ?? prev.units,
    todayWorkout: plan.todayWorkout,
    currentPlan: plan.currentPlan,
    ...(keepPlan && planDate !== next.date && { planDate }),
  }
  if (prev.date !== next.date) return { ...next, ...planParts }
  return {
    ...next,
    ...planParts,
    goals: next.goals ?? prev.goals,
    today: next.today ?? prev.today,
    weeklyTrend: next.weeklyTrend ?? prev.weeklyTrend,
  }
}

/** Read a new day this many times on its own; after that the user has Try again. */
const NEW_DAY_READS = 5

/**
 * An earlier day must not pass for today. When the new one could not be read,
 * its entries, week and workout are left out and named as failed. The plan
 * stays while a workout from it is still going on, which it keeps on screen.
 */
function withoutOldDay(data: CachedDashboard, day: string, userId?: string): DashboardData {
  const failed = new Set(data.failed).add('today').add('week')
  const keepPlan = !data.todayWorkout || workoutUnfinished(data, day, userId)
  if (!keepPlan) failed.add('plan')
  return {
    ...data,
    today: null,
    weeklyTrend: undefined,
    todayWorkout: keepPlan ? data.todayWorkout : null,
    failed: [...failed],
  }
}

/**
 * The day an unfinished workout is kept under. It is the browser's day, which
 * can differ from the shown one: days may be unreadable, and the server can
 * pass midnight first. It outlives the page, which may be left before midnight
 * and opened again after it, but not a reload.
 */
const draftDays = new WeakMap<QueryClient, string>()

/**
 * Today's payload. When a new day begins while the page is open it is read
 * again, and an unfinished workout moves along to the new day.
 */
export function useDashboardData(initialData: DashboardData | null, userId?: string) {
  const qc = useQueryClient()
  const day = useAppDay()

  const carryWorkout = useCallback(
    (to: string) => {
      const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
      const kept = draftDays.get(qc)
      const from = kept ?? shown?.date ?? to
      if (!kept || to > from) draftDays.set(qc, to)
      // A page that was loaded anew does not know the day it was left on. Only
      // yesterday's workout is taken up again; older ones stay where they are.
      if (!kept && userId) moveTrainingDrafts({ userId, from: addDays(to, -1), to })
      if (to <= from) return
      if (userId) moveTrainingDrafts({ userId, from, to })
    },
    [qc, userId]
  )

  // A layout effect, so that Today is read before Record's week: server actions
  // run one at a time, and Record asks for its new week in a normal effect.
  useLayoutEffect(() => {
    carryWorkout(day)
    let reads = 0
    const readNewDay = () => {
      const shown = qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
      if (!shown || shown.date >= day || reads >= NEW_DAY_READS) return
      reads += 1
      void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
    }
    const onShown = () => {
      if (document.visibilityState === 'hidden') return
      reads = 0
      readNewDay()
    }
    readNewDay()
    // Again if that failed, or if the server's clock had not reached midnight.
    const timer = setInterval(readNewDay, 30_000)
    document.addEventListener('visibilitychange', onShown)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onShown)
    }
  }, [day, carryWorkout, qc])

  const query = useQuery<CachedDashboard | null>({
    queryKey: DASHBOARD_KEY,
    queryFn: async () => {
      const data = await getDashboardData()
      if (!data) throw new Error('Could not read the dashboard')
      // The payload holds today's rows, so Record's copy of today follows it
      // without reads of its own.
      if (data.today) {
        const { diet_logs: dietLogs, workout_logs: workoutLogs } = data.today
        syncDay(qc, data.date, { dietLogs, workoutLogs })
      }
      // A save after midnight can read the new day before the page turns to it.
      // Not when only the server has passed it: the training screen and the
      // banner still look under this device's day.
      if (data.date <= getTodayDate()) carryWorkout(data.date)
      // Read the cache only now: entries may have been patched in meanwhile.
      return keepLastRead(qc.getQueryData<DashboardData | null>(DASHBOARD_KEY), data, userId)
    },
    // Seed first paint from the server component; never refetch on mount.
    initialData,
    // Kept for the session. If it were dropped while another page is open,
    // Back would start from `initialData` as it was before anything was logged.
    gcTime: Infinity,
  })

  const { data } = query
  const unread = query.isError || query.fetchStatus === 'paused'
  if (data && data.date < day && unread) {
    return { ...query, data: withoutOldDay(data, day, userId) }
  }
  // An earlier day's plan was kept for its workout, which is now discarded or finished.
  if (data?.planDate && !workoutUnfinished(data, day, userId)) {
    return { ...query, data: { ...data, todayWorkout: null, currentPlan: null } }
  }
  return query
}

type TodayPatch = (today: TodayStats) => TodayStats

/** The week's chart, with today's cell set to today's totals. */
function withToday(trend: WeeklyTrendData, today: TodayStats): WeeklyTrendData {
  const days = trend.days.map((day) =>
    day.isToday
      ? {
          ...day,
          kcalIntake: today.total_calories,
          kcalBurn: today.calories_burned,
          workoutMinutes: today.workout_duration,
        }
      : day
  )
  return { days, maxKcal: Math.max(0, ...days.flatMap((day) => [day.kcalIntake, day.kcalBurn])) }
}

function applyTodayPatch(
  prev: DashboardData | null | undefined,
  patch: TodayPatch
): DashboardData | null {
  if (!prev?.today) return prev ?? null
  const today = patch(prev.today)
  return {
    ...prev,
    today,
    weeklyTrend: prev.weeklyTrend && withToday(prev.weeklyTrend, today),
  }
}

/**
 * Optimistic cache mutators for the dashboard. Every logging surface uses
 * these instead of refetching, which is the core of the "instant" feel.
 */
export function useDashboardActions() {
  const qc = useQueryClient()

  const patchToday = useCallback(
    (patch: TodayPatch) => {
      qc.setQueryData<DashboardData | null>(DASHBOARD_KEY, (prev) =>
        applyTodayPatch(prev, patch)
      )
    },
    [qc]
  )

  /** Apply parsed quick-log items (food + workout) to today's totals + logs. */
  const applyQuickLogItems = useCallback(
    (items: QuickLogResult[], loggedAt = new Date().toISOString()) => {
      patchToday((today) => {
        const next = { ...today }
        const dietLogs = [...next.diet_logs]
        const workoutLogs = [...next.workout_logs]
        const foodIds = new Set(dietLogs.map((log) => log.id))
        const workoutIds = new Set(workoutLogs.map((log) => log.id))
        const { foods, workouts } = quickLogItemsToRows(items, loggedAt)
        for (const row of foods) {
          if (foodIds.has(row.id)) continue
          foodIds.add(row.id)
          dietLogs.push(row)
          next.total_calories += row.calories
          next.total_protein += row.protein
          next.total_carbs += row.carbs
          next.total_fat += row.fat
        }
        for (const row of workouts) {
          if (workoutIds.has(row.id)) continue
          workoutIds.add(row.id)
          workoutLogs.push(row)
          next.calories_burned += row.calories_burned
          next.workout_duration += row.duration_minutes
        }
        next.diet_logs = dietLogs
        next.workout_logs = workoutLogs
        return next
      })
    },
    [patchToday]
  )

  /** Add an entry, or bring one that is already there up to date. */
  const applyDietLog = useCallback(
    (item: DietLogItem) => {
      patchToday((today) => {
        const old = today.diet_logs.find((log) => log.id === item.id)
        return {
          ...today,
          total_calories: today.total_calories + item.calories - (old?.calories ?? 0),
          total_protein: today.total_protein + item.protein - (old?.protein ?? 0),
          total_carbs: today.total_carbs + item.carbs - (old?.carbs ?? 0),
          total_fat: today.total_fat + item.fat - (old?.fat ?? 0),
          diet_logs: [...today.diet_logs.filter((log) => log !== old), item],
        }
      })
    },
    [patchToday]
  )

  /** The same for a workout. */
  const applyWorkoutLog = useCallback(
    (item: WorkoutLogItem) => {
      patchToday((today) => {
        const old = today.workout_logs.find((log) => log.id === item.id)
        return {
          ...today,
          calories_burned: today.calories_burned + item.calories_burned - (old?.calories_burned ?? 0),
          workout_duration: today.workout_duration + item.duration_minutes - (old?.duration_minutes ?? 0),
          // A saved row does not name its exercises.
          workout_logs: [
            ...today.workout_logs.filter((log) => log !== old),
            { ...(old?.exercises && { exercises: old.exercises }), ...item },
          ],
        }
      })
    },
    [patchToday]
  )

  /** Take deleted rows out of today's logs and totals. */
  const removeLogs = useCallback(
    (ids: ReadonlySet<string>) => {
      patchToday((today) => {
        const foods = today.diet_logs.filter((log) => ids.has(log.id))
        const workouts = today.workout_logs.filter((log) => ids.has(log.id))
        const sum = <T,>(rows: T[], pick: (row: T) => number) =>
          rows.reduce((total, row) => total + pick(row), 0)
        return {
          ...today,
          total_calories: today.total_calories - sum(foods, (f) => f.calories),
          total_protein: today.total_protein - sum(foods, (f) => f.protein),
          total_carbs: today.total_carbs - sum(foods, (f) => f.carbs),
          total_fat: today.total_fat - sum(foods, (f) => f.fat),
          calories_burned: today.calories_burned - sum(workouts, (w) => w.calories_burned),
          workout_duration: today.workout_duration - sum(workouts, (w) => w.duration_minutes),
          diet_logs: today.diet_logs.filter((log) => !ids.has(log.id)),
          workout_logs: today.workout_logs.filter((log) => !ids.has(log.id)),
        }
      })
    },
    [patchToday]
  )

  /** The active plan was saved with these days: show them before the next read. */
  const applyPlanStructure = useCallback(
    (planId: string, structure: PlanStructure, about: { name?: string; description?: string | null } = {}) => {
      qc.setQueryData<DashboardData | null>(DASHBOARD_KEY, (prev) =>
        prev?.currentPlan?.id === planId
          ? { ...prev, currentPlan: { ...prev.currentPlan, ...about, structure } }
          : prev
      )
    },
    [qc]
  )

  /** Background refetch — used when we don't have the delta locally. */
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
  }, [qc])

  return {
    patchToday,
    applyQuickLogItems,
    applyDietLog,
    applyWorkoutLog,
    removeLogs,
    applyPlanStructure,
    invalidate,
  }
}
