/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getExerciseHistory } from '@/app/actions/training-history'
import { RunningWorkout } from '@/components/dashboard/running-workout'
import { createTrainingSession, logSet, type TrainingSession } from '@/lib/training/session-state'

vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn() }))

const day = {
  name: 'Push Day',
  rest_day: false,
  exercises: [
    { name: 'Bench Press', sets: 2, reps_min: 6, reps_max: 8, weight: 70 },
    { name: 'Dips', sets: 3, reps_min: 8, reps_max: 12, weight: null },
  ],
}

function show(change: Partial<TrainingSession> = {}, client = new QueryClient()) {
  const onResume = vi.fn()
  let session = { ...createTrainingSession('plan-1', day), requestId: 'run-1', ...change }
  session = logSet(logSet(session, 0, 1, 70, 8), 0, 2, 70, 8)
  render(
    <QueryClientProvider client={client}>
      <RunningWorkout userId="user-1" session={session} onResume={onResume} />
    </QueryClientProvider>
  )
  return { onResume }
}

describe('RunningWorkout', () => {
  it('renders the in-progress label and day name', () => {
    show()
    expect(screen.getByText('Workout in progress')).toBeInTheDocument()
    expect(screen.getByText('Push Day')).toBeInTheDocument()
  })

  it('calls onResume when Continue is clicked', () => {
    const { onResume } = show()
    screen.getByRole('button', { name: 'Continue: Workout in progress' }).click()
    expect(onResume).toHaveBeenCalledTimes(1)
  })

  it('displays a live elapsed timer', () => {
    show({ startedAt: new Date(Date.now() - 60_000) })
    expect(screen.getByText(/^\d{2}:\d{2}$/)).toHaveTextContent('01:00')
  })

  it('says how many sets are done, in all and of each exercise', () => {
    show()
    expect(screen.getByText(/2 of 5 sets/)).toBeInTheDocument()
    const [bench, dips] = screen.getAllByRole('listitem')
    expect(bench).toHaveTextContent('Bench Press2 of 270 kg')
    expect(dips).toHaveTextContent('Dips0 of 3')
  })

  it('shows last time for the exercise that is next, once Training has read it, and reads nothing itself', () => {
    const client = new QueryClient()
    const lastTime = (key: string, reps: number) => ({
      key,
      lastDate: '2026-05-07',
      lastSets: [{ weightKg: 20, reps }],
      bests: null,
    })
    client.setQueryData(['training-history', 'user-1', 'run-1'], [lastTime('bench press', 6), lastTime('dips', 11)])
    show({}, client)
    expect(screen.getByText(/^Last time .*11$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Last time .*6$/)).not.toBeInTheDocument()
    expect(getExerciseHistory).not.toHaveBeenCalled()
  })
})
