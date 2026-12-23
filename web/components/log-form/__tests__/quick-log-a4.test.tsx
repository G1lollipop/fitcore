import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse } from '@/app/actions/quickLog'
import type { NutritionDayData } from '@/app/actions/history'
import type { DashboardData, WorkoutLogItem } from '@/app/actions/types'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { en } from '@/lib/i18n/dictionaries/en'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard'
import { nutritionKey, nutritionRangeKey, workoutsKey, workoutsRangeKey } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'
import { takeFailedRequest } from '@/lib/utils/quick-log-request-id'
import { MealPhotoProvider } from '../meal-photo-context'
import { QuickLogProvider } from '../quick-log-provider'

const mocks = vi.hoisted(() => ({
  quickLog: vi.fn<(text: string, requestId: string) => Promise<QuickLogResponse>>(),
  trackLoggingEvent: vi.fn(),
  toast: vi.fn(),
  dismiss: vi.fn(),
}))

vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn() }))
vi.mock('@/lib/analytics/logging-events', () => ({
  trackLoggingEvent: mocks.trackLoggingEvent,
  elapsedLoggingMs: () => 25,
}))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: mocks.dismiss }),
}))

const text = en.logForm.quick
const MINUTE = 60_000

const savedMixed: QuickLogResponse = {
  success: true,
  items: [
    { kind: 'food', id: 'f1', name: 'salmon bowl', calories: 520, protein: 40, carbs: 50, fat: 18 },
    { kind: 'workout', id: 'w1', name: 'Rowing', sets: null, durationMinutes: 15, caloriesBurned: 150 },
  ],
}

const emptyDashboard: DashboardData = {
  date: getTodayDate(),
  goals: { target_calories: 2500, target_protein: 150, target_carbs: 300, target_fat: 80 },
  today: {
    total_calories: 0,
    total_protein: 0,
    total_carbs: 0,
    total_fat: 0,
    calories_burned: 0,
    workout_duration: 0,
    diet_logs: [],
    workout_logs: [],
  },
}

function setup(onLogged: () => void = vi.fn()) {
  const user = userEvent.setup({ delay: null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const today = getTodayDate()
  const nRangeKey = [...nutritionRangeKey, today, today]
  const wRangeKey = [...workoutsRangeKey, today, today]

  client.setQueryData(DASHBOARD_KEY, emptyDashboard)
  client.setQueryData(nutritionKey(today), {
    goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 },
    dietLogs: [],
  })
  client.setQueryData(workoutsKey(today), [])
  client.setQueryData(nRangeKey, {
    [today]: { goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 }, dietLogs: [] },
  })
  client.setQueryData(wRangeKey, { [today]: [] })

  render(
    <QueryClientProvider client={client}>
      <QuickLogProvider userId="user-1" onLogged={onLogged}>
        <MealPhotoProvider>
          <HomeLogBar userId="user-1" onLogged={onLogged} />
        </MealPhotoProvider>
      </QuickLogProvider>
    </QueryClientProvider>
  )

  const homeInput = () => screen.getByLabelText(text.homeTitle, { selector: 'textarea' })
  const submitHome = async (entry: string) => {
    await user.clear(homeInput())
    await user.type(homeInput(), `${entry}{Enter}`)
  }
  const submitFloating = async (entry: string) => {
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await user.keyboard('{Control>}k{/Control}')
    const bar = await screen.findByRole('dialog')
    const input = within(bar).getByRole('textbox')
    await user.type(input, `${entry}{Enter}`)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }

  return {
    client,
    today,
    nRangeKey,
    wRangeKey,
    homeInput,
    submitHome,
    submitFloating,
  }
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

let now = Date.now()
beforeEach(() => {
  mocks.quickLog.mockReset().mockResolvedValue(savedMixed)
  mocks.trackLoggingEvent.mockReset()
  mocks.dismiss.mockReset()
  mocks.toast.mockReset().mockImplementation(() => ({ id: 't1', dismiss: mocks.dismiss, update: vi.fn() }))
  vi.setSystemTime((now += 60 * MINUTE))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Quick Log A4 safety and Ctrl+K immediate reconciliation', () => {
  it('Ctrl+K immediately reconciles Today meal list and Record range caches without a pending placeholder', async () => {
    let resolveCall!: (r: QuickLogResponse) => void
    mocks.quickLog.mockImplementationOnce(
      () => new Promise<QuickLogResponse>((resolve) => { resolveCall = resolve })
    )
    const { client, today, nRangeKey, wRangeKey, submitFloating } = setup()

    await submitFloating('salmon bowl and rowing')
    expect(client.getQueryData<NutritionDayData>(nutritionKey(today))?.dietLogs).toEqual([])

    await act(async () => {
      resolveCall(savedMixed)
    })

    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledTimes(1))
    expect(client.getQueryData<NutritionDayData>(nutritionKey(today))?.dietLogs.map((d) => d.id)).toEqual(['f1'])
    expect(client.getQueryData<Record<string, NutritionDayData>>(nRangeKey)?.[today].dietLogs.map((d) => d.id)).toEqual(['f1'])
    expect(client.getQueryData<WorkoutLogItem[]>(workoutsKey(today))?.map((w) => w.id)).toEqual(['w1'])
    expect(client.getQueryData<Record<string, WorkoutLogItem[]>>(wRangeKey)?.[today].map((w) => w.id)).toEqual(['w1'])
    expect(client.getQueryData<DashboardData>(DASHBOARD_KEY)?.today?.total_calories).toBe(520)
  })

  it.each([
    'dashboard-cache',
    'history-cache',
    'callback',
    'telemetry',
  ] as const)(
    'home bar keeps a confirmed save saved when %s throws, and mints a fresh id for the next identical meal',
    async (failureKind) => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const onLogged = vi.fn(() => {
        if (failureKind === 'callback') throw new Error('onLogged crashed')
      })
      if (failureKind === 'telemetry') {
        mocks.trackLoggingEvent.mockImplementation((event: string) => {
          if (event === 'FitCore Logging Completed') throw new Error('telemetry crashed')
        })
      }

      const { client, today, homeInput, submitHome } = setup(onLogged)
      const origSetQueryData = client.setQueryData.bind(client)
      const origSetQueriesData = client.setQueriesData.bind(client)
      if (failureKind === 'dashboard-cache') {
        vi.spyOn(client, 'setQueryData').mockImplementation((key, updater) => {
          if (Array.isArray(key) && key[0] === DASHBOARD_KEY[0]) {
            throw new Error('dashboard patch crashed')
          }
          return origSetQueryData(key, updater)
        })
      }
      if (failureKind === 'history-cache') {
        let shouldThrow = false
        mocks.quickLog.mockImplementationOnce(async () => {
          shouldThrow = true
          return savedMixed
        })
        vi.spyOn(client, 'setQueriesData').mockImplementation((filters, updater) => {
          if (shouldThrow && Array.isArray(filters.queryKey) && filters.queryKey[0] === 'nutrition') {
            shouldThrow = false
            throw new Error('history range patch crashed')
          }
          return origSetQueriesData(filters, updater)
        })
      }

      await submitHome('salmon bowl')
      await waitFor(() => expect(screen.getByText(/Logged/)).toBeInTheDocument())
      const firstId = mocks.quickLog.mock.calls[0][1]

      // Never reclassified as failed, never restored into input, no Retry offered.
      expect(screen.queryByText(text.retry)).not.toBeInTheDocument()
      expect(screen.queryByText(text.tryLater)).not.toBeInTheDocument()
      expect(homeInput()).toHaveValue('')
      expect(takeFailedRequest('user-1', firstId)).toBeUndefined()
      expect(mocks.trackLoggingEvent.mock.calls.some(([ev]) => ev === 'FitCore Logging Failed')).toBe(false)
      if (failureKind === 'history-cache') {
        // Pending placeholder is cleaned up if history patching failed.
        expect(client.getQueryData<NutritionDayData>(nutritionKey(today))?.dietLogs.some((l) => l.pending)).toBe(false)
      }

      // Genuinely new identical meal gets a fresh request id.
      await submitHome('salmon bowl')
      await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(2))
      expect(mocks.quickLog.mock.calls[1][1]).not.toBe(firstId)
      errSpy.mockRestore()
    }
  )

  it('Ctrl+K keeps a confirmed save saved when dismiss, cache, callback, and telemetry throw', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onLogged = vi.fn(() => {
      throw new Error('callback boom')
    })
    mocks.dismiss.mockImplementationOnce(() => {
      throw new Error('dismiss boom')
    })
    mocks.trackLoggingEvent.mockImplementation((event: string) => {
      if (event === 'FitCore Logging Completed') throw new Error('telemetry boom')
    })

    const { client, submitFloating } = setup(onLogged)
    vi.spyOn(client, 'setQueryData').mockImplementation(() => {
      throw new Error('cache boom')
    })

    await submitFloating('salmon bowl')
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: text.logged })
      )
    )
    const firstId = mocks.quickLog.mock.calls[0][1]

    expect(mocks.toast.mock.calls.some(([arg]) => arg?.variant === 'destructive')).toBe(false)
    expect(takeFailedRequest('user-1', firstId)).toBeUndefined()

    // Retyping the identical meal mints a fresh request id.
    await submitFloating('salmon bowl')
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(2))
    expect(mocks.quickLog.mock.calls[1][1]).not.toBe(firstId)
    errSpy.mockRestore()
  })

  it('still remembers the request id and offers Retry on a genuinely lost response', async () => {
    mocks.quickLog.mockRejectedValueOnce(new Error('network down'))
    const { submitHome, homeInput } = setup()

    await submitHome('oatmeal')
    await waitFor(() => expect(screen.getByText(text.retry)).toBeInTheDocument())
    const firstId = mocks.quickLog.mock.calls[0][1]
    expect(homeInput()).toHaveValue('oatmeal')

    await userEvent.setup({ delay: null }).click(screen.getByText(text.retry))
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(2))
    expect(mocks.quickLog.mock.calls[1][1]).toBe(firstId)
  })
})
