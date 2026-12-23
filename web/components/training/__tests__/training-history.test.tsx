import { act, cleanup, fireEvent, render as renderPlain, screen, waitFor } from '@testing-library/react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finishTrainingSession } from '@/app/actions/training'
import { getExerciseHistory, getWorkoutSets } from '@/app/actions/training-history'
import { en } from '@/lib/i18n/dictionaries/en'
import type { ExerciseHistory } from '@/lib/metrics/training-history'
import type { PlanDay } from '@/lib/plans/types'
import { useWorkoutSets } from '@/lib/queries/training-history'
import { UnitsProvider } from '@/components/units/units-context'
import { TrainingMode } from '../training-mode'
import { renderWithQueries } from './render-with-queries'

vi.mock('@/app/actions/training', () => ({ finishTrainingSession: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({
  getExerciseHistory: vi.fn(),
  getWorkoutSets: vi.fn(),
}))
vi.mock('@/lib/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/date')>()),
  getTodayDate: () => '2026-12-22',
}))

const read = vi.mocked(getExerciseHistory)

const day: PlanDay = {
  name: 'Push',
  rest_day: false,
  exercises: [
    { name: 'Bench Press', sets: 3, reps_min: 6, reps_max: 8, weight: 60 },
    { name: 'Overhead Press', sets: 3, reps_min: 8, reps_max: 10, weight: 40 },
  ],
}

const bench: ExerciseHistory = {
  key: 'bench press',
  lastDate: '2026-12-15',
  lastSets: [
    { weightKg: 70, reps: 7 },
    { weightKg: 70, reps: 6 },
  ],
  bests: [{ weightKg: 70, reps: 7 }],
}

function open() {
  return renderWithQueries(
    <TrainingMode planId="plan-1" userId="user-1" day={day} onClose={vi.fn()} onFinish={vi.fn()} />
  )
}

/** A read whose answer the test delivers when it chooses to. */
function lateRead() {
  let resolve!: (value: ExerciseHistory[] | null) => void
  read.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
  return (value: ExerciseHistory[] | null) => act(async () => resolve(value))
}

const weight = () => screen.getByPlaceholderText('kg')
const reps = () => screen.getByPlaceholderText('reps')
const logSet = () => fireEvent.submit(weight().closest('form')!)

beforeEach(() => {
  localStorage.clear()
  read.mockReset().mockResolvedValue([])
})

describe('last time, while training', () => {
  it('shows what was lifted and when, and starts the first set from it', async () => {
    read.mockResolvedValue([bench])
    open()
    expect(await screen.findByText('70kg × 7, 6')).toBeInTheDocument()
    expect(screen.getByText(/Last time, Dec 15:/)).toBeInTheDocument()
    expect(weight()).toHaveValue(70)
    expect(reps()).toHaveValue(7)
    // The plan's own weight is not lost.
    expect(screen.getByText('Set 1 of 3, aim for 6–8 at 60kg')).toBeInTheDocument()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('does not mix the reps of a set without weight into the plan', async () => {
    read.mockResolvedValue([{ ...bench, lastSets: [{ weightKg: null, reps: 15 }] }])
    open()
    expect(await screen.findByText('15 reps')).toBeInTheDocument()
    expect(weight()).toHaveValue(60)
    expect(reps()).toHaveValue(6)
  })

  it('starts from the plan, without a word, for an exercise never done', async () => {
    read.mockResolvedValue([bench])
    open()
    await screen.findByText(/Last time/)
    fireEvent.click(screen.getByRole('button', { name: /Overhead Press/ }))
    expect(screen.queryByText(/Last time/)).not.toBeInTheDocument()
    expect(weight()).toHaveValue(40)
    expect(reps()).toHaveValue(8)
  })

  it('goes on from the sets of this session, not from last time', async () => {
    read.mockResolvedValue([bench])
    open()
    await screen.findByText(/Last time/)
    fireEvent.change(weight(), { target: { value: '65' } })
    logSet()
    expect(weight()).toHaveValue(65)
    expect(reps()).toHaveValue(7)
  })

  it('a late answer fills a form nobody touched', async () => {
    const answer = lateRead()
    open()
    expect(weight()).toHaveValue(60)
    await answer([bench])
    await screen.findByText(/Last time/)
    expect(weight()).toHaveValue(70)
  })

  it.each([
    ['typed into', () => fireEvent.change(weight(), { target: { value: '62' } }), 62, 6],
    ['stepped', () => fireEvent.click(screen.getByRole('button', { name: 'Set 1 reps: 1 more' })), 60, 7],
    ['about to be typed into', () => fireEvent.focus(weight()), 60, 6],
    ['cleared', () => fireEvent.change(weight(), { target: { value: '' } }), null, 6],
  ])('a late answer never changes a form that was %s', async (_how, touch, kg, count) => {
    const answer = lateRead()
    open()
    touch()
    await answer([bench])
    expect(await screen.findByText(/Last time/)).toBeInTheDocument()
    expect(weight()).toHaveValue(kg)
    expect(reps()).toHaveValue(count)
  })

  it('a failed read says so, claims nothing, and leaves logging alone', async () => {
    read.mockResolvedValueOnce(null)
    open()
    expect(await screen.findByText(en.trainingHistory.loadFailed)).toBeInTheDocument()
    logSet()
    expect(screen.getByText(/60kg × 6 reps/)).toBeInTheDocument()
    expect(screen.queryByText(en.trainingHistory.bestYet)).not.toBeInTheDocument()

    read.mockResolvedValue([bench])
    fireEvent.click(screen.getByRole('button', { name: en.common.tryAgain }))
    expect(await screen.findByText(/Last time/)).toBeInTheDocument()
  })
})

it('without a connection says it could not read, then reads once there is one', async () => {
  onlineManager.setOnline(false)
  try {
    read.mockResolvedValue([bench])
    open()
    expect(screen.getByText(en.trainingHistory.loadFailed)).toBeInTheDocument()
    logSet()
    expect(screen.getByText(/60kg × 6 reps/)).toBeInTheDocument()

    act(() => onlineManager.setOnline(true))
    expect(await screen.findByText(/Last time/)).toBeInTheDocument()
  } finally {
    onlineManager.setOnline(true)
  }
})

it('Record reads the sets again after the workout was finished once more', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const show = (ui: React.ReactElement) =>
    renderPlain(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
  const Sets = ({ id }: { id: string }) => <p>{useWorkoutSets(id).data?.length ?? 'none'} stored</p>
  const stored = vi.mocked(getWorkoutSets)
  const row = { exercise_name: 'Bench Press', set_number: 1, weight_kg: 60, reps: 6 }
  vi.mocked(finishTrainingSession).mockImplementation(async ({ requestId, revision }) => ({
    success: true,
    workoutLogId: requestId,
    revision,
  }))

  const onFinish = vi.fn()
  show(<TrainingMode planId="plan-1" userId="user-1" day={day} onClose={vi.fn()} onFinish={onFinish} />)
  const key = Object.keys(localStorage).find((k) => k.startsWith('fitcore-training-session:'))!
  const id = JSON.parse(localStorage.getItem(key)!).requestId as string
  // Record read an earlier save of this workout.
  stored.mockResolvedValueOnce([row])
  show(<Sets id={id} />)
  expect(await screen.findByText('1 stored')).toBeInTheDocument()

  logSet()
  fireEvent.click(screen.getByText('Finish Training'))
  await waitFor(() => expect(onFinish).toHaveBeenCalled())
  cleanup()

  stored.mockResolvedValueOnce([row, { ...row, set_number: 2 }])
  show(<Sets id={id} />)
  expect(await screen.findByText('2 stored')).toBeInTheDocument()
})

describe('Best yet', () => {
  const log = (kg: string, count: string) => {
    fireEvent.change(weight(), { target: { value: kg } })
    fireEvent.change(reps(), { target: { value: count } })
    logSet()
  }

  it('marks only sets that beat earlier workouts and this one', async () => {
    read.mockResolvedValue([bench])
    open()
    await screen.findByText(/Last time/)
    log('70', '7')
    expect(screen.queryByText(en.trainingHistory.bestYet)).not.toBeInTheDocument()
    log('72.5', '6')
    log('72.5', '6')
    const rows = screen.getAllByRole('button', { name: /^Remove set/ }).map((b) => b.closest('li')!)
    expect(rows.map((row) => row.textContent!.includes(en.trainingHistory.bestYet))).toEqual([
      false,
      true,
      false,
    ])
  })

  it('never appears the first time an exercise is done', async () => {
    open()
    await act(async () => {})
    log('100', '10')
    expect(screen.queryByText(en.trainingHistory.bestYet)).not.toBeInTheDocument()
  })
})

it('shows last time in the gym unit', async () => {
  read.mockResolvedValue([bench])
  renderWithQueries(
    <UnitsProvider choice={{ body: 'imperial', gym: null }}>
      <TrainingMode planId="plan-1" userId="user-1" day={day} onClose={vi.fn()} onFinish={vi.fn()} />
    </UnitsProvider>
  )
  expect(await screen.findByText('154.5lb × 7, 6')).toBeInTheDocument()
  expect(screen.getByText('Set 1 of 3, aim for 6–8 at 130lb')).toBeInTheDocument()
})
