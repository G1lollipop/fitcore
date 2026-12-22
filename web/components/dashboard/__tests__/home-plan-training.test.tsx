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
