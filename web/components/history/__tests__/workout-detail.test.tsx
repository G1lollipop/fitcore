import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { getWorkoutSets } from '@/app/actions/training-history'
import type { WorkoutLogItem } from '@/app/actions/types'
import { UnitsProvider } from '@/components/units/units-context'
import type { UnitChoice } from '@/lib/units'
import { en } from '@/lib/i18n/dictionaries/en'

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getWorkoutSets: vi.fn() }))

import { DayTimeline } from '../day-timeline'

const read = vi.mocked(getWorkoutSets)
const push: WorkoutLogItem = {
  id: 'w-1',
  workout_name: 'Push',
  sets: 3,
  duration_minutes: 45,
  calories_burned: 220,
  logged_at: '2026-12-15T23:00:00Z',
}
const row = (exercise_name: string, set_number: number, weight_kg: number | null, reps: number) => ({
  exercise_name,
  set_number,
  weight_kg,
  reps,
})

function open(units?: UnitChoice) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <UnitsProvider choice={units}>
        <DayTimeline dateStr="2026-12-15" userId="user-1" workoutLogs={[push]} />
      </UnitsProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup({ delay: null })
  return { user, tap: () => user.click(screen.getByRole('button', { name: /^Open Push/ })) }
}

beforeEach(() => {
  read.mockReset()
})

it('reads the sets only once the workout is opened, and lists them under their exercises', async () => {
  read.mockResolvedValue([
    row('Bench Press 4 sets 6-8 reps 70kg', 2, 70, 7),
    row('Bench Press 4 sets 6-8 reps 70kg', 1, 70, 8),
    row('Pull-ups', 1, null, 10),
  ])
  const { tap } = open()
  expect(read).not.toHaveBeenCalled()

  await tap()
  const sheet = await screen.findByRole('dialog', { name: 'Push' })
  await within(sheet).findByRole('heading', { name: 'Bench Press' })
  expect(read).toHaveBeenCalledExactlyOnceWith('w-1')
  expect(sheet).toHaveTextContent('45 min')
  expect(sheet).toHaveTextContent(/Bench Press1\s*70kg × 82\s*70kg × 7Pull-ups1\s*10 reps/)
})

it('says so when the sets could not be read, and tries again', async () => {
  read.mockResolvedValueOnce(null).mockResolvedValueOnce([])
  const { user, tap } = open()
  await tap()
  expect(await screen.findByText(en.trainingHistory.setsFailed)).toBeInTheDocument()
  expect(screen.queryByText(en.trainingHistory.noSets)).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
  expect(await screen.findByText(en.trainingHistory.noSets)).toBeInTheDocument()
})

it('without a connection says so instead of loading forever', async () => {
  onlineManager.setOnline(false)
  try {
    read.mockResolvedValue([row('Pull-ups', 1, null, 10)])
    const { tap } = open()
    await tap()
    expect(await screen.findByText(en.trainingHistory.setsFailed)).toBeInTheDocument()

    act(() => onlineManager.setOnline(true))
    expect(await screen.findByRole('heading', { name: 'Pull-ups' })).toBeInTheDocument()
  } finally {
    onlineManager.setOnline(true)
  }
})

it('still leads to the editor', async () => {
  read.mockResolvedValue([])
  const { user, tap } = open()
  await tap()
  await user.click(await screen.findByRole('button', { name: en.trainingHistory.editWorkout }))
  expect(await screen.findByRole('dialog', { name: en.logForm.edit.workoutTitle })).toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'Push' })).not.toBeInTheDocument()
})

it('lists the sets in the gym unit', async () => {
  read.mockResolvedValue([row('Bench Press 4 sets 6-8 reps 70kg', 1, 70, 8)])
  const { tap } = open({ body: 'imperial', gym: null })
  await tap()
  const sheet = await screen.findByRole('dialog', { name: 'Push' })
  await within(sheet).findByRole('heading', { name: 'Bench Press' })
  expect(sheet).toHaveTextContent('154.5lb × 8')
  expect(sheet).not.toHaveTextContent('kg')
})
