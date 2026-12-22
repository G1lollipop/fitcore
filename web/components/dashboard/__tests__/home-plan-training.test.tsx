import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import type { TodayWorkoutInfo } from '@/app/actions/types'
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

vi.mock('@/app/actions/training', () => ({ finishTrainingSession }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(),
  confirmWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),
  updatePlanStructure: vi.fn(),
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
  localStorage.clear()
  finishTrainingSession.mockClear()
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
  await user.click(screen.getByRole('button', { name: 'Finish Training' }))

  await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(1))
  const sent = finishTrainingSession.mock.calls[0]![0] as unknown as { exercises: { name: string }[] }
  expect(sent.exercises.map((exercise) => exercise.name)).toEqual(['Bench Press', 'Overhead Press'])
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
  await user.click(await screen.findByText('Workout in progress'))
  await user.click(await screen.findByRole('button', { name: 'Finish Training' }))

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
