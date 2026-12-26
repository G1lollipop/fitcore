import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { DashboardClient } from '@/components/dashboard/dashboard-client'
import { MealPhotoProvider } from '@/components/log-form/meal-photo-context'
import type { PlanDay } from '@/lib/plans/types'
import { finishTraining } from '@/components/training/__tests__/render-with-queries'
import { en } from '@/lib/i18n/dictionaries/en'
import { createTrainingSession, loadTrainingSession, logSet, saveTrainingSession } from '@/lib/training/session-state'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard'
import { moveTrainingDraft } from '@/lib/utils/training-draft-day'
import { addDays, getTodayDate } from '@/lib/utils/date'

/** The app stays open from Monday evening, 21 December 2026, into Tuesday (Chicago). */
const MONDAY = '2026-12-21'
const TUESDAY = '2026-12-22'
const EVENING = '2026-12-22T04:00:00Z' // 22:00 on Monday
const MORNING = '2026-12-22T14:00:00Z' // 08:00 on Tuesday

const { server, reads, toast } = vi.hoisted(() => ({
  toast: vi.fn(),
  server: { down: false, planDown: false, noDay: false, noPlan: false, sameName: false, ahead: false, meals: {} as Record<string, unknown[]> },
  reads: [] as string[],
}))
const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }

function dashboard(date = getTodayDate()): DashboardData {
  const diet_logs = (server.meals[date] ?? []) as DietLogItem[]
  const name = date === MONDAY || server.sameName ? 'Push' : 'Pull'
  const exercise = { name: `${name} exercise`, sets: 3, reps_min: 8, reps_max: 10, weight: 60 }
  return {
    date,
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    failed: [],
    today: {
      total_calories: diet_logs.reduce((sum, log) => sum + log.calories, 0),
      total_protein: 0, total_carbs: 0, total_fat: 0, calories_burned: 0, workout_duration: 0,
      diet_logs,
      workout_logs: [],
    },
    todayWorkout: server.noPlan ? null : {
      plan: { id: 'plan-1', name: 'My plan' },
      todayDay: { id: 'd', name, isRestDay: false },
      exercises: [{ id: 'e', text: '', exerciseName: exercise.name, sets: 3, repsMin: 8, repsMax: 10, weight: 60 }],
    },
    currentPlan: server.noPlan ? null : {
      id: 'plan-1', name: 'My plan', description: null,
      structure: { days: Array.from({ length: 7 }, () => ({ name, rest_day: false, exercises: [exercise] })) },
    },
  }
}
const days = <T,>(start: string, end: string, value: (date: string) => T) => {
  const out: Record<string, T> = {}
  for (let date = start; date <= end; date = addDays(date, 1)) out[date] = value(date)
  return out
}
const day = (date: string) => ({ goals, dietLogs: server.meals[date] ?? [] })

// No action that is not mocked below may reach a database.
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/app/actions/dashboard', () => ({
  getDashboardData: async () => {
    reads.push('dashboard')
    if (server.down) throw new Error('offline')
    // The server's clock may pass midnight before the device's does.
    const data = dashboard(server.ahead ? TUESDAY : undefined)
    if (server.noDay) return { ...data, todayWorkout: { ...data.todayWorkout!, todayDay: null, exercises: [] } }
    return server.planDown ? { ...data, failed: ['plan'], todayWorkout: null, currentPlan: null } : data
  },
}))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: async (date: string) => (server.down ? null : day(date)),
  getNutritionRange: async (start: string, end: string) => {
    reads.push(`food ${end}`)
    return server.down ? {} : days(start, end, day)
  },
  getWorkoutHistory: async (start: string, end: string) => (server.down ? {} : days(start, end, () => [])),
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ previewWorkoutPlan: vi.fn(), confirmWorkoutPlan: vi.fn(), generateWorkoutPlan: vi.fn() }))
vi.mock('@/app/actions/plans', () => ({ deletePlan: vi.fn(), updatePlanStructure: vi.fn(), createCustomPlan: vi.fn(), setCurrentPlan: vi.fn() }))
vi.mock('@/app/actions/training', () => ({
  finishTrainingSession: async ({ revision }: { revision: number }) => ({ success: true, workoutLogId: 'w', revision }),
}))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: vi.fn() }))
vi.mock('@/app/actions/settings', () => ({ updateDietPlan: vi.fn() }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/logWorkout', () => ({ deleteWorkoutLog: vi.fn(), updateWorkoutLog: vi.fn(), createWorkoutLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: async (data: unknown) => ({ success: true, data }) }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/layout/app-shell', () => ({
  AppShell: ({ children, onNavChange }: { children: ReactNode; onNavChange: (id: string) => void }) => (
    <>
      <button onClick={() => onNavChange('nutrition')}>Open Record</button>
      {children}
    </>
  ),
}))

const meal = (id: string, food_name: string, calories: number, date: string): DietLogItem => ({
  id, food_name, calories, protein: 0, carbs: 0, fat: 0, logged_at: `${date}T18:00:00.000Z`,
})
const at = (iso: string) => vi.setSystemTime(new Date(iso))
const returnToPage = async () => {
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}
const heading = () => screen.getByRole('heading', { level: 1 })
/** Today's total; Record, further down, has its own. */
const eaten = () => screen.getAllByTestId('calories-eaten')[0]
const where = { userId: 'user-1', planId: 'plan-1', dayId: '' }
const draft = (date: string) => loadTrainingSession({ ...where, date })

let client: QueryClient
let closeApp: () => void
/** Read the page's data again, as after a save. */
const readAgain = () => act(() => client.invalidateQueries({ queryKey: DASHBOARD_KEY }))

async function openApp({ again = false } = {}) {
  if (!again) client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  closeApp = render(
    <QueryClientProvider client={client}>
      <MealPhotoProvider>
        <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
      </MealPhotoProvider>
    </QueryClientProvider>
  ).unmount
  await act(async () => {})
  reads.length = 0
  return userEvent.setup({ delay: null })
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true
  vi.useFakeTimers({ toFake: ['Date'] })
  at(EVENING)
  localStorage.clear()
  server.down = false
  server.planDown = false
  server.noDay = false
  server.noPlan = false
  server.sameName = false
  server.ahead = false
  server.meals = {
    '2026-12-19': [meal('m0', 'Saturday soup', 400, '2026-12-19')],
    [MONDAY]: [meal('m1', 'Rice bowl', 700, MONDAY)],
    [TUESDAY]: [meal('m2', 'Oatmeal', 300, TUESDAY)],
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  MotionGlobalConfig.skipAnimations = false
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('an app left open overnight', () => {
  it("shows the new day's total, plan and Record day when the page is shown again", async () => {
    const user = await openApp()
    expect(eaten()).toHaveTextContent('700')
    const line = () => screen.getByRole('button', { name: /^1 logged today/ })
    expect(line()).toHaveTextContent('Rice bowl')
    expect(screen.getByText('Push')).toBeInTheDocument()

    at(MORNING)
    await returnToPage()

    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(line()).toHaveTextContent('Oatmeal')
    expect(screen.getByText('Tuesday, December 22')).toBeInTheDocument()
    expect(screen.queryByText('Push')).not.toBeInTheDocument()
    expect(screen.getByText('Pull')).toBeInTheDocument()
    // Today comes first: the server answers one request at a time.
    expect(reads).toEqual(['dashboard', `food ${TUESDAY}`])

    await user.click(screen.getByRole('button', { name: 'Open Record' }))
    expect(screen.getByLabelText(en.history.pickDay)).toHaveValue(TUESDAY)
    expect(await screen.findByRole('button', { name: /edit oatmeal/i })).toBeInTheDocument()
  })

  it('turns the day when midnight passes on a visible page', async () => {
    await openApp()
    at('2026-12-22T06:00:01Z')
    await waitFor(() => expect(eaten()).toHaveTextContent('300'), { timeout: 4000 })
  })

  it('reads nothing again while the day is the same', async () => {
    await openApp()
    at('2026-12-22T05:59:00Z') // 23:59 on Monday
    await returnToPage()
    expect(reads).toEqual([])
  })

  it('stays on an earlier day picked in Record', async () => {
    const user = await openApp()
    await user.click(screen.getByRole('button', { name: 'Open Record' }))
    fireEvent.change(screen.getByLabelText(en.history.pickDay), { target: { value: '2026-12-19' } })

    at(MORNING)
    await returnToPage()

    expect(await screen.findByText('Saturday soup')).toBeInTheDocument()
    expect(screen.getByLabelText(en.history.pickDay)).toHaveValue('2026-12-19')
    expect(screen.getByLabelText(en.history.pickDay)).toHaveAttribute('max', TUESDAY)
  })

  it('keeps a sentence that was typed but not sent', async () => {
    const user = await openApp()
    const bar = screen.getByRole('textbox', { name: en.logForm.quick.homeTitle })
    await user.type(bar, 'two eggs and')
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(bar).toBeInTheDocument()
    expect(bar).toHaveValue('two eggs and')
  })

  it('waits for an open form, and turns the day once it is closed', async () => {
    const user = await openApp()
    await user.click(screen.getByRole('button', { name: 'Open Record' }))
    await user.click(await screen.findByRole('button', { name: en.history.addFood }))
    await user.type(within(screen.getByRole('dialog')).getByLabelText(en.logForm.edit.foodName), 'Late toast')

    at(MORNING)
    await returnToPage()
    expect(within(screen.getByRole('dialog')).getByLabelText(en.logForm.edit.foodName)).toHaveValue('Late toast')
    expect(reads).toEqual([])

    await user.click(screen.getByRole('button', { name: en.common.cancel }))
    await waitFor(() => expect(screen.getByLabelText(en.history.pickDay)).toHaveValue(TUESDAY), { timeout: 4000 })
  })

  it("never passes yesterday off as today when the new day cannot be read, and recovers", async () => {
    const user = await openApp()
    server.down = true
    at(MORNING)
    await returnToPage()

    await waitFor(() => expect(screen.getByRole('heading', { name: en.common.loadFailed.today })).toBeInTheDocument())
    expect(screen.queryByText('Rice bowl')).not.toBeInTheDocument()
    expect(screen.queryByText('Push')).not.toBeInTheDocument()
    expect(screen.getByText(en.common.loadFailed.plan)).toBeInTheDocument()

    server.down = false
    await user.click(screen.getAllByRole('button', { name: en.common.tryAgain })[0]!)
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(screen.getByText('Pull')).toBeInTheDocument()
  })
})

describe('a workout in progress at midnight', () => {
  const startWorkout = () => {
    const { days: week } = dashboard().currentPlan!.structure as { days: PlanDay[] }
    const session = logSet(createTrainingSession('plan-1', week[0]!), 0, 1, 62.5, 8)
    saveTrainingSession(session, { ...where, date: MONDAY })
    return session
  }

  it('can be resumed on the new day with its sets', async () => {
    const { requestId } = startWorkout()
    const user = await openApp()
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(screen.getByText('Pull')).toBeInTheDocument())

    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    expect(draft(MONDAY)).toBeNull()
    await user.click(screen.getByRole('button', { name: new RegExp(en.training.mode.inProgress) }))
    expect(await screen.findByText(/62\.5\s*kg/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Push exercise' })).toBeInTheDocument()
  })

  it.each([
    ['the new day arrives', false],
    ['the new day cannot be read', true],
  ])('stays on screen when %s', async (_what, down) => {
    startWorkout()
    const user = await openApp()
    await user.click(screen.getByRole('button', { name: new RegExp(en.training.mode.inProgress) }))
    server.down = down
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(reads).toContain('dashboard'))
    await act(async () => {})
    expect(screen.getByRole('heading', { name: 'Push exercise' })).toBeInTheDocument()
    expect(screen.getByText(/62\.5\s*kg/)).toBeInTheDocument()
  })

  it('moves along to the new day when its plan was deleted', async () => {
    const { requestId } = startWorkout()
    server.noPlan = true
    const user = await openApp()
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    await user.click(resume())
    expect(await screen.findByText(/62\.5\s*kg/)).toBeInTheDocument()
  })

  const resume = () => screen.getByRole('button', { name: new RegExp(en.training.mode.inProgress) })
  const start = () => screen.queryByRole('button', { name: /start/i })

  it("does not offer Start for the new day's workout, which would open the old one", async () => {
    startWorkout()
    const user = await openApp()
    expect(start()).not.toBeInTheDocument() // Push is the workout in progress.
    at(MORNING)
    await returnToPage()
    expect(await screen.findByText('Pull')).toBeInTheDocument()
    expect(start()).not.toBeInTheDocument()
    expect(screen.getByText(en.dashboard.todayPlan.startBlocked)).toBeInTheDocument()

    // Once it is discarded, today's workout can be started.
    vi.stubGlobal('confirm', () => true)
    await user.click(resume())
    await user.click(screen.getByRole('button', { name: /^(exit|discard)/i }))
    vi.unstubAllGlobals()
    await user.click(start()!)
    expect(screen.getByRole('heading', { name: 'Pull exercise' })).toBeInTheDocument()
  })

  it('names the finished workout, not the plan day of the new day', async () => {
    startWorkout()
    const user = await openApp()
    at(MORNING)
    await returnToPage()
    await screen.findByText('Pull')
    await user.click(resume())
    await screen.findByRole('button', { name: 'Finish Training' })
    finishTraining()
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: "1 set, 2 skipped." }))
    )
  })

  it.each([
    ['with logged sets', true],
    ['before the first set', false],
  ])('keeps the screen and a half-typed set %s when only the plan cannot be read', async (_what, sets) => {
    if (sets) startWorkout()
    const user = await openApp()
    await user.click(sets ? resume() : start()!)
    const reps = screen.getByPlaceholderText('reps')
    await user.clear(reps)
    await user.type(reps, '7')
    server.planDown = true
    at(MORNING)
    await returnToPage()

    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(reps).toBeInTheDocument()
    expect(reps).toHaveValue(7)
    // Closing it leaves a way back only to a workout that has sets.
    await user.click(screen.getByRole('button', { name: /^(back|minimize)/i }))
    if (sets) expect(resume()).toBeInTheDocument()
    else expect(screen.getByText(en.common.loadFailed.plan)).toBeInTheDocument()
  })

  it("stops showing yesterday's plan once its workout is finished and the plan still cannot be read", async () => {
    startWorkout()
    const user = await openApp()
    server.planDown = true
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    await user.click(resume())
    await screen.findByRole('button', { name: 'Finish Training' })
    finishTraining()
    expect(await screen.findByText(en.common.loadFailed.plan)).toBeInTheDocument()
    expect(screen.queryByText('Push')).not.toBeInTheDocument()
  })

  it('carries it over a day that could not be read', async () => {
    const { requestId } = startWorkout()
    await openApp()
    server.down = true
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(draft(TUESDAY)?.requestId).toBe(requestId))

    at('2026-12-23T14:00:00Z')
    await returnToPage()
    expect(draft('2026-12-23')?.requestId).toBe(requestId)
    expect(draft(TUESDAY)).toBeNull()
    expect(resume()).toBeInTheDocument()
  })

  it("does not take an opened workout without a set for a reason to show yesterday's plan", async () => {
    const empty = createTrainingSession('plan-1', { name: 'Push', rest_day: false, exercises: [] })
    saveTrainingSession(empty, { ...where, date: MONDAY })
    await openApp()
    server.down = true
    at(MORNING)
    await returnToPage()
    expect(await screen.findByText(en.common.loadFailed.plan)).toBeInTheDocument()
    expect(screen.queryByText('Push')).not.toBeInTheDocument()
  })

  it('is carried over when an entry saved in a form reads the new day first', async () => {
    const { requestId } = startWorkout()
    const user = await openApp()
    await user.click(screen.getAllByRole('button', { name: en.logForm.quick.manual })[0])
    await user.type(within(screen.getByRole('dialog')).getByLabelText(en.logForm.edit.foodName), 'Toast')
    at(MORNING)
    await user.click(screen.getByRole('button', { name: en.logForm.create.save }))
    await waitFor(() => expect(screen.getByText('Pull')).toBeInTheDocument())
    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    expect(resume()).toBeInTheDocument()
  })

  it('stays open when the new day has no workout', async () => {
    startWorkout()
    const user = await openApp()
    await user.click(resume())
    server.noDay = true
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    expect(screen.getByRole('button', { name: 'Finish Training' })).toBeInTheDocument()
  })

  const discard = async (user: Awaited<ReturnType<typeof openApp>>) => {
    vi.stubGlobal('confirm', () => true)
    await user.click(screen.getByRole('button', { name: /^(exit|discard)/i }))
    vi.unstubAllGlobals()
  }

  it('stays within reach while only the server has passed midnight', async () => {
    const { requestId } = startWorkout()
    const user = await openApp()
    at('2026-12-22T05:59:50Z') // 23:59:50 on Monday
    server.ahead = true
    server.sameName = true // It passes for the shown day's workout, so only the banner opens it.
    await readAgain()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))

    expect(draft(MONDAY)?.requestId).toBe(requestId)
    expect(start()).not.toBeInTheDocument()
    await user.click(resume())
    expect(screen.getByText(/62\.5\s*kg/)).toBeInTheDocument()
  })

  it('keeps the sets that are logged while only the server has passed midnight', async () => {
    startWorkout()
    const user = await openApp()
    await user.click(resume())
    at('2026-12-22T05:59:50Z')
    server.ahead = true
    await readAgain()
    await user.click(screen.getByRole('button', { name: /^log set/i }))
    await user.click(screen.getByRole('button', { name: /^(back|minimize)/i }))
    at('2026-12-22T06:00:10Z')
    await returnToPage()

    expect(draft(TUESDAY)?.exercises[0]!.completedSets).toHaveLength(2)
    expect(draft(MONDAY)).toBeNull()
    await user.click(resume())
    expect(screen.getByRole('button', { name: /^log set 3/i })).toBeInTheDocument()
  })

  it('opens with its sets when midnight passed a moment ago', async () => {
    startWorkout()
    const user = await openApp()
    at('2026-12-22T06:00:00Z') // The page turns the day only at its next check.
    fireEvent.click(resume())
    expect(screen.getByText(/62\.5\s*kg/)).toBeInTheDocument()
    expect(draft(MONDAY)).toBeNull()
    await user.click(screen.getByRole('button', { name: /^(back|minimize)/i }))
    expect(draft(TUESDAY)?.exercises[0]!.completedSets).toHaveLength(1)
  })

  it('does not offer Start when both plan days have the same name', async () => {
    startWorkout()
    server.sameName = true
    await openApp()
    expect(resume()).toBeInTheDocument()
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    // The workout that is going on, and today's.
    expect(screen.getAllByText('Push', { selector: '.font-display' })).toHaveLength(2)
    expect(start()).not.toBeInTheDocument()
    expect(screen.getByText(en.dashboard.todayPlan.startBlocked)).toBeInTheDocument()
    expect(resume()).toBeInTheDocument()
  })

  it.each([
    ['is read again', 'up'],
    ['still cannot be read', 'planDown'],
    ['cannot be read because nothing can', 'down'],
  ])("drops yesterday's plan after a discard when the plan %s", async (_what, state) => {
    startWorkout()
    const user = await openApp()
    server.planDown = true
    at(MORNING)
    await returnToPage()
    await waitFor(() => expect(eaten()).toHaveTextContent('300'))
    await user.click(resume())
    server.planDown = state === 'planDown'
    server.down = state === 'down'
    reads.length = 0
    await discard(user)

    expect(reads).toContain('dashboard')
    expect(await screen.findByText(state === 'up' ? 'Pull' : en.common.loadFailed.plan)).toBeInTheDocument()
    expect(screen.queryByText('Push')).not.toBeInTheDocument()
    if (state !== 'up') expect(start()).not.toBeInTheDocument()
  })

  it('reads nothing when a workout is only minimized, or discarded with the plan at hand', async () => {
    startWorkout()
    const user = await openApp()
    await user.click(resume())
    await user.click(screen.getByRole('button', { name: /^(back|minimize)/i }))
    await user.click(resume())
    await discard(user)
    expect(reads).toEqual([])
  })

  it('is carried over when the page was left before midnight and opened again after it', async () => {
    const { requestId } = startWorkout()
    await openApp()
    closeApp()
    at(MORNING)
    await openApp({ again: true })
    await waitFor(() => expect(screen.getByText('Pull')).toBeInTheDocument())
    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    expect(draft(MONDAY)).toBeNull()
    expect(resume()).toBeInTheDocument()
  })

  it('leaves no second copy, unless that one has a set the new one lacks', () => {
    const move = () => moveTrainingDraft({ userId: 'user-1', planId: 'plan-1', from: MONDAY, to: TUESDAY })
    const first = startWorkout()
    const second = logSet(first, 0, 2, 65, 6)

    saveTrainingSession(second, { ...where, date: TUESDAY })
    move()
    expect(draft(MONDAY)).toBeNull()
    expect(draft(TUESDAY)?.exercises[0]!.completedSets).toHaveLength(2)

    saveTrainingSession(second, { ...where, date: MONDAY })
    saveTrainingSession(first, { ...where, date: TUESDAY })
    move()
    expect(draft(MONDAY)?.exercises[0]!.completedSets).toHaveLength(2)
  })

  it('does not replace a workout already started on the new day', async () => {
    startWorkout()
    const other = createTrainingSession('plan-1', { name: 'Pull', rest_day: false, exercises: [] })
    saveTrainingSession(other, { ...where, date: TUESDAY })
    await openApp()
    at(MORNING)
    await returnToPage()
    expect(draft(TUESDAY)?.requestId).toBe(other.requestId)
  })
})

describe('a workout left unfinished, after the page is loaded anew', () => {
  /** A stored workout with one set of this weight, or only opened when there is none. */
  const leave = (date: string, weight: number | null, name = 'Push', place = where) => {
    const day: PlanDay = {
      name,
      rest_day: false,
      exercises: [{ name: `${name} exercise`, sets: 3, reps_min: 8, reps_max: 10, weight: 60 }],
    }
    const opened = createTrainingSession('plan-1', day)
    const session = weight === null ? opened : logSet(opened, 0, 1, weight, 8)
    saveTrainingSession(session, { ...place, date })
    return session
  }
  const banner = () => screen.queryByRole('button', { name: new RegExp(en.training.mode.inProgress) })
  const stored = () =>
    Object.keys(localStorage).filter((key) => key.includes('training-session')).map((key) => localStorage.getItem(key)!)

  it('is offered with its sets on the next day', async () => {
    at(MORNING)
    const { requestId } = leave(MONDAY, 62.5)
    const user = await openApp()
    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    expect(draft(MONDAY)).toBeNull()
    await user.click(banner()!)
    expect(await screen.findByText(/62\.5kg × 8 reps/)).toBeInTheDocument()
    await screen.findByRole('button', { name: 'Finish Training' })
    finishTraining()
    await waitFor(() => expect(stored()).toEqual([]))
  })

  it.each([
    ['with sets of its own', 80, ['80', '62.5']],
    ['that was only opened', null, ['62.5']],
  ])("keeps both beside one from today %s, and offers them in turn", async (_what, weight, order) => {
    at(MORNING)
    leave(MONDAY, 62.5)
    const { requestId } = leave(TUESDAY, weight, 'Pull')
    const user = await openApp()
    expect(draft(TUESDAY)?.requestId).toBe(requestId)
    expect(stored()).toHaveLength(2)
    for (const kg of order) {
      await waitFor(() => expect(banner()).toBeInTheDocument())
      await user.click(banner()!)
      expect(await screen.findByText(new RegExp(`${kg.replace('.', '\\.')}kg × 8 reps`))).toBeInTheDocument()
      await screen.findByRole('button', { name: 'Finish Training' })
      finishTraining()
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Finish Training' })).not.toBeInTheDocument())
    }
    expect(stored()).toHaveLength(weight === null ? 1 : 0)
  })

  it('leaves older workouts and those of other users where they are', async () => {
    at(MORNING)
    leave('2026-12-20', 50)
    const other = { ...where, userId: 'user-2' }
    const theirs = leave(MONDAY, 55, 'Push', other)
    await openApp()
    expect(banner()).not.toBeInTheDocument()
    expect(draft('2026-12-20')).not.toBeNull()
    expect(draft(TUESDAY)).toBeNull()
    expect(loadTrainingSession({ ...other, date: MONDAY })?.requestId).toBe(theirs.requestId)
  })

  // Both are 23:30 on the Sunday the clocks change; an hour off is another day.
  it.each([
    ['back', '2026-11-02T05:30:00Z', '2026-10-31', '2026-11-01'],
    ['forward', '2027-03-15T04:30:00Z', '2027-03-13', '2027-03-14'],
  ])('knows yesterday on the day the clocks go %s', async (_what, now, yesterday, today) => {
    at(now)
    const { requestId } = leave(yesterday, 62.5)
    await openApp()
    expect(draft(today)?.requestId).toBe(requestId)
    expect(draft(yesterday)).toBeNull()
  })
})
