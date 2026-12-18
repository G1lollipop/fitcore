import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

const mocks = vi.hoisted(() => ({
  deleteDietLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
}))

vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: mocks.deleteDietLog }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: mocks.deleteWorkoutLog,
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))

import { DayTimeline } from '../day-timeline'

const diet = (id: string, food_name: string, logged_at: string, extra?: Partial<DietLogItem>): DietLogItem => ({
  id,
  food_name,
  calories: 300,
  protein: 20,
  carbs: 30,
  fat: 10,
  logged_at,
  ...extra,
})

const workout = (id: string, workout_name: string, logged_at: string): WorkoutLogItem => ({
  id,
  workout_name,
  sets: 4,
  duration_minutes: 30,
  calories_burned: 220,
  logged_at,
})

function renderTimeline(dietLogs: DietLogItem[], workoutLogs: WorkoutLogItem[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onChange = vi.fn()
  const view = render(
    <QueryClientProvider client={client}>
      <DayTimeline
        dateStr="2026-07-07"
        userId="user-1"
        dietData={{ goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 }, dietLogs }}
        workoutLogs={workoutLogs}
        onChange={onChange}
      />
    </QueryClientProvider>
  )
  return { ...view, onChange }
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  mocks.deleteDietLog.mockReset().mockResolvedValue({ success: true })
  mocks.deleteWorkoutLog.mockReset().mockResolvedValue({ success: true })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('DayTimeline (Record)', () => {
  it('renders meal headings with emoji in slot order and workouts last', () => {
    renderTimeline(
      [
        // 2026-07-07 CDT (UTC-5): 08:00 breakfast, 12:00 lunch, 15:00 snack, 19:00 dinner, 23:00 late night
        diet('d-late', 'Greek yogurt', '2026-07-08T04:00:00Z'),
        diet('d-dinner', 'Salmon', '2026-07-08T00:00:00Z'),
        diet('d-snack', 'Apple', '2026-07-07T20:00:00Z'),
        diet('d-lunch', 'Burrito bowl', '2026-07-07T17:00:00Z'),
        diet('d-breakfast', 'Oatmeal', '2026-07-07T13:00:00Z'),
      ],
      [workout('w-1', 'Morning run', '2026-07-07T12:00:00Z')]
    )

    const headingTexts = [
      '🥣 Breakfast',
      '🥗 Lunch',
      '🍪 Snack',
      '🍽️ Dinner',
      /🌙 Late [Nn]ight/,
      '🏋️ Workouts',
    ]
    const positions = headingTexts.map((pattern) => {
      const el = screen.getByText(pattern)
      return el
    })
    for (let i = 0; i < positions.length - 1; i++) {
      expect(positions[i].compareDocumentPosition(positions[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.getByText('Oatmeal')).toBeInTheDocument()
    expect(screen.getByText('Morning run')).toBeInTheDocument()
  })

  it('shows pending rows without edit or delete buttons', () => {
    renderTimeline([diet('p-1', 'Mystery meal', '2026-07-07T17:00:00Z', { pending: true })])

    expect(screen.getByText('Mystery meal')).toBeInTheDocument()
    expect(screen.getByText('Logging…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('requires two taps to delete a meal row and resets after 3 seconds', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { onChange } = renderTimeline([diet('d-1', 'Oatmeal', '2026-07-07T13:00:00Z')])

    const firstTap = screen.getByRole('button', { name: 'Delete' })
    await user.click(firstTap)
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Tap again to delete' })).toHaveTextContent('Delete?')

    // Timeout disarms without deleting
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()

    // Two quick taps delete
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Tap again to delete' }))
    expect(mocks.deleteDietLog).toHaveBeenCalledTimes(1)
    expect(mocks.deleteDietLog).toHaveBeenCalledWith('d-1')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('requires two taps to delete a workout row', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderTimeline([], [workout('w-1', 'Squats', '2026-07-07T17:00:00Z')])

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(mocks.deleteWorkoutLog).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Tap again to delete' }))
    expect(mocks.deleteWorkoutLog).toHaveBeenCalledTimes(1)
    expect(mocks.deleteWorkoutLog).toHaveBeenCalledWith('w-1')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('uses Today boundaries for the five unified time ranges and keeps dictionary labels', () => {
    // 2026-07-07 CDT (UTC-5):
    //   02:00 -> 07:00Z (was Breakfast in Record, now Late night at bottom of same day)
    //   10:15 -> 15:15Z (was Lunch in Record, now Breakfast)
    //   13:00 -> 18:00Z (was Snack in Record, now Lunch)
    //   16:10 -> 21:10Z (was Dinner in Record, now Snack)
    //   21:15 -> 2026-07-08T02:15Z (was Late Night in Record, now Dinner)
    renderTimeline([
      diet('d-early', 'Midnight oats', '2026-07-07T07:00:00Z'),
      diet('d-b', 'Brunch toast', '2026-07-07T15:15:00Z'),
      diet('d-l', 'Beef burrito bowl', '2026-07-07T18:00:00Z'),
      diet('d-s', 'Protein shake', '2026-07-07T21:10:00Z'),
      diet('d-d', 'Late pasta', '2026-07-08T02:15:00Z'),
    ])

    const ordered = [
      screen.getByText('🥣 Breakfast'),
      screen.getByText('Brunch toast'),
      screen.getByText('🥗 Lunch'),
      screen.getByText('Beef burrito bowl'),
      screen.getByText('🍪 Snack'),
      screen.getByText('Protein shake'),
      screen.getByText('🍽️ Dinner'),
      screen.getByText('Late pasta'),
      screen.getByText('🌙 Late night'),
      screen.getByText('Midnight oats'),
    ]
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(ordered[i].compareDocumentPosition(ordered[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })
})
