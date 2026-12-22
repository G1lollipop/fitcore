import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

const mocks = vi.hoisted(() => ({
  deleteDietLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))

vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: mocks.deleteDietLog }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: mocks.deleteWorkoutLog,
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: mocks.createWorkoutLog,
}))
vi.mock('@/app/actions/training-history', () => ({ getWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))

import { useToast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { workoutsRangeKey } from '@/lib/queries/history'
import { DayTimeline } from '../day-timeline'

/** What the latest message says. */
const memoryToast = () => renderHook(() => useToast()).result.current.toasts[0]?.description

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

function renderTimeline(dietLogs: DietLogItem[], workoutLogs: WorkoutLogItem[] = [], markedIds?: ReadonlySet<string>) {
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
        markedIds={markedIds}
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
  it('lists meals and workouts together, newest first, with their Chicago times', () => {
    renderTimeline(
      [
        // 2026-07-07 CDT (UTC-5)
        diet('d-breakfast', 'Oatmeal', '2026-07-07T13:00:00Z'),
        diet('d-dinner', 'Salmon', '2026-07-08T00:00:00Z'),
        diet('d-lunch', 'Burrito bowl', '2026-07-07T17:30:00Z'),
      ],
      [workout('w-1', 'Morning run', '2026-07-07T12:00:00Z')]
    )

    const rows = screen.getAllByRole('listitem').map((row) => row.textContent)
    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatch(/7 pm.*Salmon.*300/)
    expect(rows[1]).toMatch(/12:30 pm.*Burrito bowl/)
    expect(rows[2]).toMatch(/8 am.*Oatmeal/)
    expect(rows[3]).toMatch(/7 am.*Morning run.*30 min.*burned.*220/)
  })

  it('marks only entries the AI estimated this session', () => {
    const { container } = renderTimeline(
      [diet('d-1', 'Oatmeal', '2026-07-07T13:00:00Z'), diet('d-2', 'Apple', '2026-07-07T15:00:00Z')],
      [],
      new Set(['d-2'])
    )
    expect(container.querySelectorAll('mark')).toHaveLength(1)
    expect(container.querySelector('mark')!.closest('li')).toHaveTextContent('Apple')
  })

  it('offers adding by hand on an empty day', () => {
    renderTimeline([])
    expect(screen.getByText(/Nothing here yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Food' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Workout' })).toBeInTheDocument()
  })

  it('shows pending rows without edit or delete buttons', () => {
    renderTimeline([diet('p-1', 'Mystery meal', '2026-07-07T17:00:00Z', { pending: true })])

    expect(screen.getByText('Mystery meal')).toBeInTheDocument()
    expect(screen.getByText('Working it out…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
  })

  it('requires two taps to delete a meal row and resets after 3 seconds', async () => {
    vi.useFakeTimers()
    const { onChange } = renderTimeline([diet('d-1', 'Oatmeal', '2026-07-07T13:00:00Z')])

    fireEvent.click(screen.getByRole('button', { name: /^Delete/ }))
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^Tap again to delete/ })).toHaveTextContent('Delete?')

    // Timeout disarms without deleting
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByRole('button', { name: /^Delete/ })).toBeInTheDocument()
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()

    // Two quick taps delete
    fireEvent.click(screen.getByRole('button', { name: /^Delete/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Tap again to delete/ }))
    })
    expect(mocks.deleteDietLog).toHaveBeenCalledTimes(1)
    expect(mocks.deleteDietLog).toHaveBeenCalledWith('d-1')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['meal', [diet('d-1', 'Oatmeal', '2026-07-07T13:00:00Z')], [], mocks.deleteDietLog],
    ['workout', [], [workout('w-1', 'Squats', '2026-07-07T17:00:00Z')], mocks.deleteWorkoutLog],
  ])('keeps the page when deleting a %s gets no answer, and accepts that it was already gone', async (_kind, diets, workouts, remove) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    remove
      .mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
      .mockResolvedValueOnce({ success: false, error: 'RECORD_NOT_FOUND' })
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderTimeline(diets, workouts)
    const twoTaps = async () => {
      await user.click(screen.getByRole('button', { name: /^Delete/ }))
      await user.click(screen.getByRole('button', { name: /^Tap again to delete/ }))
    }

    await twoTaps()
    await waitFor(() => expect(memoryToast()).toBe(en.errors.NO_ANSWER))
    expect(screen.getByRole('button', { name: /^Delete (Oatmeal|Squats)/ })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()

    await twoTaps()
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    vi.mocked(console.error).mockRestore()
  })

  it('shows a workout once when reconnecting already read it before the retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const day = '2026-07-07'
    const server: WorkoutLogItem[] = []
    // The first save is stored, but its answer never arrives.
    mocks.createWorkoutLog.mockImplementation(async (id: string, input: Omit<WorkoutLogItem, 'id' | 'logged_at'>) => {
      const stored = server.find((row) => row.id === id)
      if (stored) return { success: true, data: stored }
      server.push({ ...input, id, logged_at: '2026-07-07T17:00:00Z' })
      onlineManager.setOnline(false)
      throw new TypeError('Failed to fetch')
    })
    function Record() {
      const { data } = useQuery({
        queryKey: [...workoutsRangeKey, day, day],
        queryFn: async () => ({ [day]: [...server] }),
      })
      return <DayTimeline dateStr={day} userId="user-1" workoutLogs={data?.[day]} onChange={() => {}} />
    }
    const user = userEvent.setup({ delay: null })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Record />
      </QueryClientProvider>
    )
    const rows = () => screen.queryAllByRole('button', { name: /^Delete Swim/, hidden: true })
    try {
      await user.click(screen.getByRole('button', { name: 'Workout' }))
      await user.type(screen.getByLabelText(en.logForm.edit.workoutName), 'Swim')
      const add = screen.getByRole('button', { name: en.logForm.create.save })
      await user.click(add)
      await waitFor(() => expect(add).toBeEnabled())
      expect(rows()).toHaveLength(0)

      act(() => onlineManager.setOnline(true))
      await waitFor(() => expect(rows()).toHaveLength(1))
      await user.click(add)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(rows()).toHaveLength(1)
      expect(server).toHaveLength(1)
    } finally {
      onlineManager.setOnline(true)
      vi.mocked(console.error).mockRestore()
    }
  })

  it('requires two taps to delete a workout row', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderTimeline([], [workout('w-1', 'Squats', '2026-07-07T17:00:00Z')])

    await user.click(screen.getByRole('button', { name: /^Delete/ }))
    expect(mocks.deleteWorkoutLog).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /^Tap again to delete/ }))
    expect(mocks.deleteWorkoutLog).toHaveBeenCalledTimes(1)
    expect(mocks.deleteWorkoutLog).toHaveBeenCalledWith('w-1')
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
