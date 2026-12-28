import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TodayWorkoutInfo, WorkoutLogItem } from '@/app/actions/types'
import type { PlanDay } from '@/lib/plans/types'
import { finishTraining } from '@/components/training/__tests__/render-with-queries'
import { en } from '@/lib/i18n/dictionaries/en'
import { calculateTodayWorkout } from '@/lib/plans/today-workout'
import { HomePlanSection } from '../home-plan-section'

const { finishTrainingSession } = vi.hoisted(() => ({
  finishTrainingSession: vi.fn(async (input: { revision: number }) => ({
    success: true,
    workoutLogId: 'w-1',
    revision: input.revision,
  })),
}))

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn(), getWorkoutHistory: vi.fn() }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('@/app/actions/training', () => ({ finishTrainingSession }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),

  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
}))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))

const push = {
  name: 'Push',
  rest_day: false,
  exercises: [
    { name: 'Bench Press', sets: 1, reps_min: 6, reps_max: 8, weight: 70 },
    { name: 'Overhead Press', sets: 3, reps_min: 8, reps_max: 10, weight: 40 },
  ],
}

// Built the way the dashboard action builds it.
const workout = calculateTodayWorkout({ days: [push] }, 0)!
const info: TodayWorkoutInfo = {
  plan: { id: 'plan-1', name: 'My plan' },
  todayDay: { id: 'today-1', name: 'Push', isRestDay: false },
  exercises: workout.exercises as NonNullable<TodayWorkoutInfo>['exercises'],
}

beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.setSystemTime('2026-07-08T18:00:00Z')
  localStorage.clear()
  finishTrainingSession.mockClear()
  toast.mockClear()
})

it('trains and saves exercises under their plain names, without sets, reps or weight', async () => {
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HomePlanSection info={info} userId="user-1" />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) }))

  expect(screen.getByRole('heading', { level: 2, name: 'Bench Press' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Log set 1' }))
  await screen.findByRole('button', { name: 'Finish Training' })
  finishTraining()

  await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(1))
  const sent = finishTrainingSession.mock.calls[0]![0] as unknown as { exercises: { name: string }[] }
  expect(sent.exercises.map((exercise) => exercise.name)).toEqual(['Bench Press', 'Overhead Press'])
  // Back on Today, with what it came to.
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Push saved', description: '1 set, 3 skipped.' })
    )
  )
})

it('keeps an unfinished workout within reach when an adjusted plan becomes the active one', async () => {
  const user = userEvent.setup({ delay: null })
  const client = new QueryClient()
  const page = (shown: TodayWorkoutInfo) => (
    <QueryClientProvider client={client}>
      <HomePlanSection info={shown} userId="user-1" />
    </QueryClientProvider>
  )
  const { rerender } = render(page(info))
  await user.click(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) }))
  await user.click(screen.getByRole('button', { name: 'Log set 1' }))
  await user.click(screen.getByRole('button', { name: /Minimize/ }))
  expect(await screen.findByText('Workout in progress')).toBeInTheDocument()

  rerender(page({ ...info!, plan: { id: 'plan-2', name: 'My plan, adjusted' } }))
  await user.click(await screen.findByRole('button', { name: /Workout in progress/ }))
  await screen.findByRole('button', { name: 'Finish Training' })
  finishTraining()

  // Saved with its set, under the plan it was trained on, and nothing is left behind.
  await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(1))
  const sent = finishTrainingSession.mock.calls[0]![0] as unknown as {
    planId: string
    exercises: { name: string; sets: unknown[] }[]
  }
  expect(sent.planId).toBe('plan-1')
  expect(JSON.stringify(sent.exercises[0])).toContain('70')
  await waitFor(() => expect(Object.keys(localStorage).filter((key) => key.includes('session'))).toEqual([]))
})

describe('when the plan is changed with AI around a workout of today', () => {
  const plan = (days: PlanDay[]) => ({ id: 'plan-1', name: 'My plan', description: null, structure: { days } })
  const legs = { ...push, name: 'Legs' }
  const log = {
    id: 'log-1',
    workout_name: 'Push',
    sets: 4,
    duration_minutes: 30,
    calories_burned: 200,
    plan_id: 'plan-1',
    day_id: null,
    session_revision: 4,
    logged_at: new Date().toISOString(),
    exercises: info!.exercises.map((ex) => ex.exerciseName),
  } as unknown as WorkoutLogItem
  const page = (client: QueryClient, today: PlanDay, days: PlanDay[], logs: WorkoutLogItem[] = []) => (
    <QueryClientProvider client={client}>
      <HomePlanSection
        info={{ ...info!, todayDay: { id: 'today-1', name: today.name, isRestDay: false } }}
        currentPlan={plan(days)}
        todayWorkoutLogs={logs}
        userId="user-1"
      />
    </QueryClientProvider>
  )
  const renamed = { ...push, name: 'Push and arms' }

  it.each([
    ['another day changes', push, [push, { ...legs, exercises: [] }]],
    ['the day of the finished workout is renamed', renamed, [renamed, legs]],
  ])('it stays Done when %s', (_what, today, days) => {
    render(page(new QueryClient(), today, days, [log]))
    expect(screen.getByText(/4 sets in 30 min/)).toBeInTheDocument()
  })

  it.each([
    ['another one', { ...log, exercises: ['Sun Salutation', 'Tree Pose'] }],
    ['one whose exercises are not known', { ...log, exercises: undefined }],
  ])('a workout that took the place of the finished one can be started: %s', (_what, done) => {
    const yoga = { ...push, name: 'Yoga' }
    render(page(new QueryClient(), yoga, [yoga, legs], [done as WorkoutLogItem]))
    expect(screen.queryByText(/4 sets in 30 min/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) })).toBeInTheDocument()
  })

  it('another workout that comes to today can be started', () => {
    render(page(new QueryClient(), legs, [legs, push], [log]))
    expect(screen.queryByText(/4 sets in 30 min/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) })).toBeInTheDocument()
  })

  it('an open workout goes on with the exercises it was started with, and is saved under the same plan', async () => {
    const user = userEvent.setup({ delay: null })
    const client = new QueryClient()
    const { rerender } = render(page(client, push, [push, legs]))
    await user.click(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) }))
    await user.click(screen.getByRole('button', { name: 'Log set 1' }))
    await user.click(screen.getByRole('button', { name: /Minimize/ }))

    rerender(page(client, renamed, [renamed, legs]))
    // It is this workout, so nothing says to finish another one first.
    expect(screen.queryByText(en.dashboard.todayPlan.startBlocked)).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /Workout in progress/ }))
    await screen.findByRole('button', { name: 'Finish Training' })
    finishTraining()
    await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(1))
    expect(finishTrainingSession.mock.calls[0]![0]).toMatchObject({
      planId: 'plan-1',
      workoutName: 'Push',
      exercises: [{ name: 'Bench Press' }, { name: 'Overhead Press' }],
    })
  })
})

describe('a minimized workout whose plan is deleted', () => {
  const sessions = () => Object.keys(localStorage).filter((key) => key.includes('session'))
  const running = () => screen.findByRole('button', { name: /^Continue: Workout in progress/ })
  const show = (shown: TodayWorkoutInfo, onRetry?: () => void) => {
    const client = new QueryClient()
    const page = (now: TodayWorkoutInfo, retry?: () => void) => (
      <QueryClientProvider client={client}>
        <HomePlanSection info={now} userId="user-1" onRetry={retry} />
      </QueryClientProvider>
    )
    const { rerender, unmount } = render(page(shown, onRetry))
    return { unmount, now: (next: TodayWorkoutInfo) => rerender(page(next)) }
  }
  /** Logs a set, minimizes, and deletes the plan. */
  async function deleteDuringWorkout() {
    const user = userEvent.setup({ delay: null })
    const view = show(info)
    await user.click(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) }))
    await user.click(screen.getByRole('button', { name: 'Log set 1' }))
    await user.click(screen.getByRole('button', { name: /Minimize/ }))
    await running()
    view.now(null)
    return { user, ...view }
  }

  it('can be resumed and saved with its sets', async () => {
    const { user } = await deleteDuringWorkout()
    expect(screen.getByText(en.plans.ai.title)).toBeInTheDocument()
    await user.click(await running())
    expect(await screen.findByText(/70kg × 6 reps|1 of 1 done/)).toBeInTheDocument()

    await screen.findByRole('button', { name: 'Finish Training' })
    finishTraining()
    await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(1))
    expect(finishTrainingSession.mock.calls[0]![0]).toMatchObject({ planId: 'plan-1', workoutName: 'Push' })
    await waitFor(() => expect(sessions()).toEqual([]))
    await waitFor(() => expect(screen.queryByText(en.training.mode.inProgress)).not.toBeInTheDocument())
  })

  it('can be discarded, only after asking', async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { user } = await deleteDuringWorkout()
    await user.click(await running())
    await user.click(await screen.findByRole('button', { name: en.training.mode.discard }))
    expect(confirm).toHaveBeenCalledWith(en.training.mode.discardConfirm)
    expect(sessions()).toHaveLength(1)

    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: en.training.mode.discard }))
    expect(sessions()).toEqual([])
    vi.unstubAllGlobals()
  })

  it.each<[string, TodayWorkoutInfo, (() => void) | undefined]>([
    ['without a plan', null, undefined],
    ['while the plan cannot be read', null, () => {}],
    ['with a new plan', { ...info!, plan: { id: 'plan-2', name: 'Next' } }, undefined],
    [
      'on a rest day of a new plan',
      { plan: { id: 'plan-2', name: 'Next' }, todayDay: { id: 'r', name: 'Rest day', isRestDay: true }, exercises: [] },
      undefined,
    ],
    [
      'with a new plan that has no day for today',
      { plan: { id: 'plan-2', name: 'Next' }, todayDay: null, exercises: [] },
      undefined,
    ],
  ])('is still there after the page is opened again %s', async (_what, later, onRetry) => {
    const { user, unmount } = await deleteDuringWorkout()
    unmount()
    show(later, onRetry)
    await user.click(await running())
    expect(await screen.findByText('1 of 1 done')).toBeInTheDocument()
  })

  it('stays open, with a half-typed set, when the plan goes away under it', async () => {
    const user = userEvent.setup({ delay: null })
    const { now } = show(info)
    await user.click(screen.getByRole('button', { name: new RegExp(en.dashboard.todayPlan.startLong) }))
    const weight = screen.getByLabelText('Set 1 weight in kg')
    await user.clear(weight)
    await user.type(weight, '82')
    now(null)
    expect(screen.getByLabelText('Set 1 weight in kg')).toBe(weight)
    expect(weight).toHaveValue(82)
  })

  it("never offers another user's workout", async () => {
    const { unmount } = await deleteDuringWorkout()
    unmount()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <HomePlanSection info={null} userId="user-2" />
      </QueryClientProvider>
    )
    expect(screen.queryByText(en.training.mode.inProgress)).not.toBeInTheDocument()
  })
})

it('counts one exercise as one', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HomePlanSection info={{ ...info!, exercises: info!.exercises.slice(0, 1) }} userId="user-1" />
    </QueryClientProvider>
  )
  expect(screen.getByText(/1 exercise\b/)).toBeInTheDocument()
})
