import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardData, DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { NutritionDayData } from '@/app/actions/history'
import { DASHBOARD_KEY, useDashboardActions, useDashboardData } from '../dashboard'
import { nutritionKey, nutritionRangeKey, useHistoryActions, workoutsKey, workoutsRangeKey } from '../history'
import { useLogChanges } from '../log-changes'

const { clock, getDashboardData } = vi.hoisted(() => ({
  clock: { today: '2026-10-08' }, // a Thursday
  getDashboardData: vi.fn(),
}))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData }))
vi.mock('@/lib/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/date')>()),
  getTodayDate: () => clock.today,
}))

const TODAY = '2026-10-08'
const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }
const food = (id: string, extra?: Partial<DietLogItem>): DietLogItem => ({
  id,
  food_name: id,
  calories: 100,
  protein: 10,
  carbs: 10,
  fat: 1,
  logged_at: `${TODAY}T17:00:00Z`,
  ...extra,
})
const run: WorkoutLogItem = {
  id: 'run',
  workout_name: 'Run',
  sets: null,
  duration_minutes: 30,
  calories_burned: 300,
  logged_at: `${TODAY}T18:00:00Z`,
}
const trendDay = (dateIso: string, isToday = false) => ({
  dateIso,
  kcalIntake: isToday ? 0 : 50,
  kcalBurn: 0,
  workoutMinutes: 0,
  isToday,
})

function payload(diet_logs: DietLogItem[] = [], workout_logs: WorkoutLogItem[] = [], date = TODAY): DashboardData {
  return {
    date,
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    today: {
      total_calories: 0,
      total_protein: 0,
      total_carbs: 0,
      total_fat: 0,
      calories_burned: 0,
      workout_duration: 0,
      diet_logs,
      workout_logs,
    },
    weeklyTrend: { days: [trendDay('2026-10-07'), trendDay(TODAY, true)], maxKcal: 50 },
  }
}

// The ranges Record has loaded: this week, and an older day picked by date.
const week = ['2026-10-02', TODAY]
const older = ['2026-09-15', '2026-09-15']

it('holds a workout once per id, as last added', () => {
  const client = new QueryClient()
  client.setQueryData([...workoutsRangeKey, ...week], { [TODAY]: [] })
  const { result } = renderHook(() => useHistoryActions(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  const longer = { ...run, duration_minutes: 45 }
  act(() => {
    result.current.addPendingWorkout(TODAY, run)
    result.current.addPendingWorkout(TODAY, longer)
  })
  expect(client.getQueryData([...workoutsRangeKey, ...week])).toEqual({ [TODAY]: [longer] })
  expect(client.getQueryData(workoutsKey(TODAY))).toEqual([longer])
})

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  for (const [start, end] of [week, older]) {
    client.setQueryData([...nutritionRangeKey, start, end], { [end!]: { goals, dietLogs: [] } })
    client.setQueryData([...workoutsRangeKey, start, end], { [end!]: [] })
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(
    () => ({ data: useDashboardData(payload()).data, changes: useLogChanges(), actions: useDashboardActions() }),
    { wrapper }
  )
  /** The Record ranges marked for another read, e.g. `nutrition 2026-10-02`. */
  const staleRanges = () =>
    client
      .getQueryCache()
      .findAll({ predicate: (q) => q.queryKey[1] === 'range' && q.state.isInvalidated })
      .map((q) => `${q.queryKey[0]} ${q.queryKey[2]}`)
  return { client, result, staleRanges }
}

beforeEach(() => {
  clock.today = TODAY
  getDashboardData.mockReset().mockImplementation(async () => payload())
})

describe('what is read again after a save', () => {
  it('nothing, when the caches already hold the entry', async () => {
    const { result, staleRanges } = setup()
    await act(async () => result.current.changes.handleLogged(TODAY))
    expect(getDashboardData).not.toHaveBeenCalled()
    expect(staleRanges()).toEqual([])
  })

  it.each([
    ['the entry could not be placed exactly', undefined, TODAY],
    ['the page still shows yesterday', '2026-10-09', '2026-10-09'],
  ])('everything, when %s', async (_why, patchedDate, today) => {
    const { result, staleRanges } = setup()
    clock.today = today
    await act(async () => result.current.changes.handleLogged(patchedDate))
    expect(getDashboardData).toHaveBeenCalledTimes(1)
    expect(staleRanges()).toHaveLength(4)
  })

  it('one dashboard read after a change to today, which also updates Record', async () => {
    const { client, result, staleRanges } = setup()
    client.setQueryData(nutritionKey(TODAY), { goals, dietLogs: [food('old'), food('parsing', { pending: true })] })
    getDashboardData.mockImplementation(async () => payload([food('eggs')], [run]))
    act(() => result.current.changes.handleDayChanged({ date: TODAY, kind: 'food', patched: false }))

    await waitFor(() => expect(result.current.data?.today?.diet_logs).toHaveLength(1))
    expect(getDashboardData).toHaveBeenCalledTimes(1)
    expect(staleRanges()).toEqual([])
    const ids = (logs?: { id: string }[]) => logs?.map((log) => log.id)
    const record = client.getQueryData<Record<string, NutritionDayData>>([...nutritionRangeKey, ...week])
    expect(ids(record?.[TODAY]?.dietLogs)).toEqual(['eggs'])
    expect(ids(client.getQueryData<Record<string, WorkoutLogItem[]>>([...workoutsRangeKey, ...week])?.[TODAY])).toEqual(
      ['run']
    )
    // The line still being parsed is not on the server yet, so it stays.
    expect(ids(client.getQueryData<NutritionDayData>(nutritionKey(TODAY))?.dietLogs)).toEqual(['eggs', 'parsing'])
  })

  it.each([
    ['an edit earlier this week', { date: '2026-10-06', kind: 'food', patched: false }, ['nutrition 2026-10-02'], 1],
    ['a back-dated entry earlier this week', { date: '2026-10-06', kind: 'workout', patched: true }, [], 1],
    ['a back-dated entry last week', { date: '2026-10-03', kind: 'food', patched: true }, [], 0],
    ['an edit on an older day', { date: '2026-09-15', kind: 'workout', patched: false }, ['workouts 2026-09-15'], 0],
  ] as const)('only what %s touches', async (_what, change, ranges, dashboardReads) => {
    const { result, staleRanges } = setup()
    await act(async () => result.current.changes.handleDayChanged(change))
    expect(staleRanges()).toEqual(ranges)
    expect(getDashboardData).toHaveBeenCalledTimes(dashboardReads)
  })

  it.each([
    ['food', food('eggs')],
    ['workout', run],
  ] as const)('both days of a moved %s, which leaves the old one at once', async (kind, log) => {
    const { client, result, staleRanges } = setup()
    getDashboardData.mockImplementation(() => new Promise(() => {}))
    client.setQueryData(['training-history', 'user-1', 's'], [])
    const [name, prefix] =
      kind === 'food' ? (['nutrition', nutritionRangeKey] as const) : (['workouts', workoutsRangeKey] as const)
    const ids = (range: string[], day: string) => {
      const held = client.getQueryData<Record<string, NutritionDayData | WorkoutLogItem[]>>([...prefix, ...range])?.[
        day
      ]
      return (Array.isArray(held) ? held : held?.dietLogs)?.map(({ id }) => id)
    }
    const move = (date: string, movedTo: string) =>
      act(async () => result.current.changes.handleDayChanged({ date, movedTo, kind, patched: false, edited: log }))
    const shown = () => client.getQueryData<DashboardData>(DASHBOARD_KEY)!.today!
    const onToday = () => {
      const today = shown()
      return [...today.diet_logs, ...today.workout_logs].map(({ id }) => id)
    }

    await move('2026-09-15', TODAY)
    expect(onToday()).toEqual([log.id])
    expect(ids(week, TODAY)).toEqual([log.id])
    expect(ids(older, '2026-09-15')).toEqual([])
    expect(staleRanges()).toEqual([`${name} 2026-09-15`])

    await move(TODAY, '2026-09-15')
    expect(onToday()).toEqual([])
    expect(ids(week, TODAY)).toEqual([])
    expect(ids(older, '2026-09-15')).toEqual([log.id])
    expect(shown()).toMatchObject({ total_calories: 0, calories_burned: 0 })
    // The dashboard is read for today, and "last time" when it was a workout.
    expect(getDashboardData).toHaveBeenCalled()
    expect(client.getQueryState(['training-history', 'user-1', 's'])!.isInvalidated).toBe(kind === 'workout')
  })

  it('the dashboard and every nutrition day, when the targets change', async () => {
    const { result, staleRanges } = setup()
    await act(async () => result.current.changes.handleTargetsSaved())
    expect(getDashboardData).toHaveBeenCalledTimes(1)
    expect(staleRanges()).toEqual(['nutrition 2026-10-02', 'nutrition 2026-09-15'])
  })
})

describe("patching today's dashboard", () => {
  it("moves today's cell in the week chart with the totals, and back on undo", () => {
    const { client, result } = setup()
    const trend = () => client.getQueryData<DashboardData>(DASHBOARD_KEY)!.weeklyTrend!
    act(() =>
      result.current.actions.applyQuickLogItems(
        [
          { kind: 'food', id: 'f', name: 'Bowl', calories: 520, protein: 40, carbs: 50, fat: 18 },
          { kind: 'workout', id: 'w', name: 'Row', sets: null, durationMinutes: 15, caloriesBurned: 150 },
        ],
        '2026-10-08T17:00:00.000Z'
      )
    )
    expect(trend().maxKcal).toBe(520)
    expect(trend().days[1]).toMatchObject({ kcalIntake: 520, kcalBurn: 150, workoutMinutes: 15 })
    expect(client.getQueryData<DashboardData>(DASHBOARD_KEY)?.today?.diet_logs[0]?.logged_at).toBe(
      '2026-10-08T17:00:00.000Z'
    )

    act(() => result.current.actions.removeLogs(new Set(['f', 'w'])))
    expect(trend().maxKcal).toBe(50)
    expect(trend().days[1]).toMatchObject({ kcalIntake: 0, kcalBurn: 0, workoutMinutes: 0 })
  })
})
