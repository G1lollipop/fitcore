import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse } from '@/app/actions/quickLog'
import type { NutritionDayData } from '@/app/actions/history'
import type { DashboardData } from '@/app/actions/types'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { en } from '@/lib/i18n/dictionaries/en'
import { saveDietLog } from '@/app/actions/food-log'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard'
import { nutritionKey, nutritionRangeKey, workoutsRangeKey } from '@/lib/queries/history'
import { getTodayDate } from '@/lib/utils/date'
import { MealPhotoProvider } from '@/components/meal/meal-photo-context'
import { QuickLogProvider } from '../quick-log-provider'

const mocks = vi.hoisted(() => ({
  quickLog: vi.fn<(text: string, requestId: string) => Promise<QuickLogResponse>>(),
  track: vi.fn(),
  toast: vi.fn(),
  dismiss: vi.fn(),
}))

vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/food-log', () => ({ updateDietLog: vi.fn(), saveDietLog: vi.fn(), deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn() }))
vi.mock('@vercel/analytics', () => ({ track: mocks.track }))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: mocks.dismiss }),
}))

const text = en.logForm.quick
const MINUTE = 60_000

const mixedSaved: QuickLogResponse = {
  success: true,
  items: [
    { kind: 'food', id: 'f1', name: 'chicken breast', calories: 165, protein: 31, carbs: 0, fat: 3.6 },
    { kind: 'workout', id: 'w1', name: 'Running', sets: null, durationMinutes: 20, caloriesBurned: 200 },
  ],
}

const singleFoodSaved: QuickLogResponse = {
  success: true,
  items: [{ kind: 'food', id: 'f2', name: 'egg', calories: 100, protein: 6, carbs: 1, fat: 5 }],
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

function setup(userIdArg: string | null = 'user-1') {
  const userId = userIdArg ?? undefined
  const user = userEvent.setup({ delay: null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const today = getTodayDate()
  const onLogged = vi.fn()
  const nRangeKey = [...nutritionRangeKey, today, today]
  const wRangeKey = [...workoutsRangeKey, today, today]

  client.setQueryData(DASHBOARD_KEY, emptyDashboard)
  client.setQueryData(nutritionKey(today), {
    goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 },
    dietLogs: [],
  })
  client.setQueryData(nRangeKey, {
    [today]: { goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 }, dietLogs: [] },
  })
  client.setQueryData(wRangeKey, { [today]: [] })

  render(
    <QueryClientProvider client={client}>
      <QuickLogProvider userId={userId} onLogged={onLogged}>
        <MealPhotoProvider>
          <HomeLogBar userId={userId} onLogged={onLogged} />
        </MealPhotoProvider>
      </QuickLogProvider>
    </QueryClientProvider>
  )

  const homeInput = () => screen.getByLabelText(text.homeTitle, { selector: 'textarea' })

  const submitHome = async (entry: string) => {
    await user.clear(homeInput())
    await user.type(homeInput(), `${entry}{Enter}`)
  }

  const openFloatingAndSubmit = async (entry: string) => {
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await user.keyboard('{Control>}k{/Control}')
    const bar = await screen.findByRole('dialog')
    const input = within(bar).getByRole('textbox')
    await user.type(input, `${entry}{Enter}`)
  }

  const dayDietLogs = () => client.getQueryData<NutritionDayData>(nutritionKey(today))?.dietLogs ?? []
  const dashboardToday = () => client.getQueryData<DashboardData>(DASHBOARD_KEY)?.today

  return {
    user,
    client,
    today,
    onLogged,
    homeInput,
    submitHome,
    openFloatingAndSubmit,
    dayDietLogs,
    dashboardToday,
  }
}

function assertCleanTelemetryProps(entryText: string, requestId?: string) {
  for (const [, props] of mocks.track.mock.calls) {
    const serialized = JSON.stringify(props)
    expect(serialized).not.toContain(entryText)
    if (requestId) expect(serialized).not.toContain(requestId)
    expect(props).not.toHaveProperty('calories')
    expect(props).not.toHaveProperty('userId')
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
  mocks.quickLog.mockReset().mockResolvedValue(singleFoodSaved)
  mocks.track.mockReset()
  mocks.dismiss.mockReset()
  mocks.toast.mockReset().mockImplementation(() => ({ id: 't1', dismiss: mocks.dismiss, update: vi.fn() }))
  vi.setSystemTime((now += 60 * MINUTE))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Quick Log feedback, placeholder lifecycle, and telemetry', () => {
  it.each(['AI_UNAVAILABLE', 'DEMO_LIMIT_REACHED'])(
    'offers to add the entry by hand after %s, with the words already typed',
    async (error) => {
      mocks.quickLog.mockResolvedValueOnce({ success: false, error } as QuickLogResponse)
      vi.mocked(saveDietLog).mockResolvedValueOnce({
        success: true,
        data: {
          id: 'm1',
          food_name: 'chicken tacos',
          calories: 480,
          protein: 30,
          carbs: 40,
          fat: 20,
          logged_at: new Date().toISOString(),
        },
      })
      const { user, submitHome, homeInput, onLogged, dashboardToday } = setup()
      await submitHome('chicken tacos')
      // A guest without AI actions cannot retry, but can sign up.
      const wayOn = error === 'AI_UNAVAILABLE' ? text.retry : en.demo.signUp
      const first = await screen.findByRole('button', { name: wayOn })
      await user.click(within(first.parentElement!).getByRole('button', { name: text.manual }))

      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByDisplayValue('chicken tacos')).toBeInTheDocument()
      await user.type(within(dialog).getByLabelText(/calories/i), '480')
      await user.click(within(dialog).getByRole('button', { name: /^(add|save)/i }))

      await waitFor(() => expect(onLogged).toHaveBeenCalledTimes(1))
      expect(dashboardToday()?.total_calories).toBe(480)
      // It is logged now: the failed words are not waiting to be sent again.
      expect(homeInput()).toHaveValue('')
      expect(screen.queryByRole('button', { name: text.retry })).not.toBeInTheDocument()
    }
  )

  it('gives focus back to the pencil when manual entry is closed', async () => {
    const { user } = setup()
    const pencil = screen.getByRole('button', { name: text.manual })
    await user.click(pencil)
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(pencil).toHaveFocus())
  })

  it('home bar inserts a placeholder while pending, reconciles mixed save, and tracks exactly one outcome', async () => {
    let resolveCall!: (r: QuickLogResponse) => void
    mocks.quickLog.mockImplementationOnce(
      () =>
        new Promise<QuickLogResponse>((resolve) => {
          resolveCall = resolve
        })
    )
    const { submitHome, dayDietLogs, dashboardToday, onLogged } = setup()

    await submitHome('chicken breast and 20 min run')
    expect(dayDietLogs()).toHaveLength(1)
    expect(dayDietLogs()[0].pending).toBe(true)
    expect(onLogged).not.toHaveBeenCalled()

    await act(async () => {
      resolveCall(mixedSaved)
    })

    await waitFor(() =>
      expect(screen.getByText('Logged · 1 food (+165 kcal) · 1 workout (−200 kcal)')).toBeInTheDocument()
    )
    expect(dayDietLogs().some((l) => l.pending)).toBe(false)
    expect(dayDietLogs().map((l) => l.id)).toEqual(['f1'])
    expect(dashboardToday()?.total_calories).toBe(165)
    expect(dashboardToday()?.calories_burned).toBe(200)
    expect(onLogged).toHaveBeenCalledTimes(1)

    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Completed',
    ])
    expect(mocks.track.mock.calls[1][1]).toMatchObject({
      source: 'text',
      entry_point: 'home_log_bar',
      item_count: 2,
    })
    assertCleanTelemetryProps('chicken breast and 20 min run', mocks.quickLog.mock.calls[0][1])
  })

  it('home bar handles nothingToLog neutrally, drops placeholder, skips onLogged, and offers no Retry', async () => {
    mocks.quickLog.mockResolvedValueOnce({ success: true, items: [], nothingToLog: true })
    const { submitHome, dayDietLogs, onLogged } = setup()

    await submitHome('what should I eat tonight?')
    await waitFor(() => expect(screen.getByText(text.nothingToLog)).toBeInTheDocument())
    expect(dayDietLogs()).toEqual([])
    expect(onLogged).not.toHaveBeenCalled()
    expect(screen.queryByText(text.retry)).not.toBeInTheDocument()
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Nothing To Log',
    ])
    assertCleanTelemetryProps('what should I eat tonight?', mocks.quickLog.mock.calls[0][1])
  })

  it('home bar handles refused and lost requests with Retry and failure telemetry', async () => {
    mocks.quickLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const { submitHome, dayDietLogs, onLogged, homeInput } = setup()

    await submitHome('steak')
    await waitFor(() => expect(screen.getByText(text.retry)).toBeInTheDocument())
    expect(dayDietLogs()).toEqual([])
    expect(onLogged).not.toHaveBeenCalled()
    expect(homeInput()).toHaveValue('steak')
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Failed',
    ])
    expect(mocks.track.mock.calls[1][1]).toMatchObject({
      source: 'text',
      entry_point: 'home_log_bar',
      failure_reason: 'request_failed',
    })

    mocks.track.mockReset()
    mocks.quickLog.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await submitHome('soup')
    await waitFor(() => expect(screen.getByText(en.errors.NO_ANSWER!)).toBeInTheDocument())
    expect(screen.getByText(text.retry)).toBeInTheDocument()
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Failed',
    ])
  })

  it('home bar handles signed-out submission inline with authentication_required telemetry', async () => {
    const { submitHome } = setup(null)

    await submitHome('apple')
    await waitFor(() => expect(screen.getByText(text.loginFirst)).toBeInTheDocument())
    expect(mocks.quickLog).not.toHaveBeenCalled()
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Failed',
    ])
    expect(mocks.track.mock.calls[1][1]).toMatchObject({
      entry_point: 'home_log_bar',
      failure_reason: 'authentication_required',
    })
  })

  it('Ctrl+K bar adds no placeholder, dismisses loading toast, and formats saved/nothingToLog/refused/lost toasts', async () => {
    let resolveCall!: (r: QuickLogResponse) => void
    mocks.quickLog.mockImplementationOnce(
      () =>
        new Promise<QuickLogResponse>((resolve) => {
          resolveCall = resolve
        })
    )
    const { openFloatingAndSubmit, dayDietLogs, dashboardToday, onLogged } = setup()

    await openFloatingAndSubmit('chicken breast and run')
    // No pending placeholder is added by Ctrl+K.
    expect(dayDietLogs()).toEqual([])
    expect(mocks.toast).toHaveBeenCalledWith({
      title: text.parsing,
      description: text.parsingDesc('chicken breast and run'),
    })

    await act(async () => {
      resolveCall(mixedSaved)
    })
    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledTimes(1))
    expect(mocks.toast).toHaveBeenLastCalledWith({
      title: text.logged,
      description: '1 food (+165 kcal) · 1 workout (−200 kcal)',
    })
    expect(dashboardToday()?.total_calories).toBe(165)
    expect(onLogged).toHaveBeenCalledTimes(1)
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Completed',
    ])
    expect(mocks.track.mock.calls[1][1]).toMatchObject({
      entry_point: 'floating_quick_log',
      item_count: 2,
    })
    assertCleanTelemetryProps('chicken breast and run', mocks.quickLog.mock.calls[0][1])

    // nothingToLog
    mocks.track.mockReset()
    mocks.quickLog.mockResolvedValueOnce({ success: true, items: [], nothingToLog: true })
    await openFloatingAndSubmit('remember to drink water')
    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledTimes(2))
    expect(mocks.toast).toHaveBeenLastCalledWith({ title: text.nothingToLog })
    expect(onLogged).toHaveBeenCalledTimes(1)
    expect(mocks.track.mock.calls.map(([event]) => event)).toEqual([
      'FitCore Logging Attempt',
      'FitCore Logging Nothing To Log',
    ])

    // refused
    mocks.track.mockReset()
    mocks.quickLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    await openFloatingAndSubmit('salad')
    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledTimes(3))
    expect(mocks.toast).toHaveBeenLastCalledWith({
      variant: 'destructive',
      title: text.logFailed,
      description: en.errors.DB_INSERT_FAILED,
    })

    // lost
    mocks.track.mockReset()
    mocks.quickLog.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await openFloatingAndSubmit('toast')
    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledTimes(4))
    expect(mocks.toast).toHaveBeenLastCalledWith({
      variant: 'destructive',
      title: text.logFailed,
      description: en.errors.NO_ANSWER,
    })
  })

  it('reuses a failed request id at 9:59 and mints a fresh id at 10:00 across bars', async () => {
    mocks.quickLog.mockRejectedValueOnce(new Error('timeout'))
    const { submitHome, openFloatingAndSubmit } = setup()

    await submitHome('banana')
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(1))
    const firstId = mocks.quickLog.mock.calls[0][1]
    await waitFor(() => expect(screen.getByText(text.retry)).toBeInTheDocument())

    // 9:59 later: Ctrl+K reuses the failed id.
    vi.setSystemTime(Date.now() + 9 * MINUTE + 59_000)
    mocks.quickLog.mockRejectedValueOnce(new Error('still offline'))
    await openFloatingAndSubmit('banana')
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(2))
    expect(mocks.quickLog.mock.calls[1][1]).toBe(firstId)

    // 10:00 later: fresh id.
    vi.setSystemTime(Date.now() + 10 * MINUTE)
    await submitHome('banana')
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(3))
    expect(mocks.quickLog.mock.calls[2][1]).not.toBe(firstId)
  })
})
