import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentPlan, DashboardData, TodayWorkoutInfo } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanPreviewPayload, PlanStructure } from '@/lib/plans/types'
import { useDashboardData } from '@/lib/queries/dashboard'
import { getTodayDate } from '@/lib/utils/date'
import { HomePlanSection } from '../home-plan-section'

const { deletePlan, previewWorkoutPlan, confirmWorkoutPlan, generateWorkoutPlan, updatePlanStructure, getDashboardData, toast } = vi.hoisted(() => ({
  deletePlan: vi.fn(),
  updatePlanStructure: vi.fn(),
  previewWorkoutPlan: vi.fn(),
  confirmWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
  getDashboardData: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn(), getWorkoutHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan,
  confirmWorkoutPlan,
  generateWorkoutPlan,
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan,
  updatePlanStructure,
  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
}))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData }))
vi.mock('@/components/training/training-mode', () => ({ TrainingMode: () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

const text = en.plans.detail

/** A plan that trains the same exercise every day, so the exercise identifies it. */
function weekOf(name: string, exercise: string): PlanPreviewPayload {
  return {
    name,
    frequency_per_week: 7,
    days: Array.from({ length: 7 }, (_, i) => ({
      name: `Day ${i + 1}`,
      rest_day: false,
      exercises: [{ name: exercise, sets: 3, reps_min: 8, reps_max: 12, weight: null }],
    })),
  }
}

const info: TodayWorkoutInfo = {
  plan: { id: 'plan-1', name: 'My plan' },
  todayDay: { id: 'day-1', name: 'Day 1', isRestDay: false },
  exercises: [],
}

// Stands in for the server: applying a plan makes it the current one.
let current: CurrentPlan

const dashboard = (): DashboardData => ({
  date: getTodayDate(),
  goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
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
  todayWorkout: info,
  currentPlan: current,
})

/** The section fed from the dashboard payload, as the home page does. */
function Home({ initial }: { initial: DashboardData }) {
  const { data } = useDashboardData(initial)
  return (
    <HomePlanSection
      info={data?.todayWorkout ?? null}
      currentPlan={data?.currentPlan}
      userId="user-1"
    />
  )
}

const sheet = () => screen.getByRole('dialog')
const button = (name: string) => within(sheet()).getByRole('button', { name })

/** The sheet lists this exercise on the lines of all seven days. */
const expectWeekOf = (exercise: string) =>
  waitFor(() =>
    expect(
      within(sheet())
        .getAllByRole('button', { name: /^Edit / })
        .filter((line) => within(line).queryByText(exercise))
    ).toHaveLength(7)
  )

const expectClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

async function openSheet() {
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}
    >
      <Home initial={dashboard()} />
    </QueryClientProvider>
  )
  const reopen = async () => {
    await user.click(screen.getByText(en.dashboard.todayPlan.viewWeek))
    await screen.findByRole('dialog')
  }
  await reopen()
  await expectWeekOf('Row')

  const adjust = async (instruction: string) => {
    await user.click(button(text.aiAdjustTrigger))
    await user.type(screen.getByPlaceholderText(text.aiPlaceholder), `${instruction}{Enter}`)
  }
  return { user, reopen, adjust }
}

beforeEach(() => {
  vi.clearAllMocks()
  current = { id: 'plan-1', name: 'My plan', description: null, structure: { days: weekOf('', 'Row').days } }
  getDashboardData.mockImplementation(async () => dashboard())
  confirmWorkoutPlan.mockImplementation(async (plan: PlanPreviewPayload) => {
    current = { id: 'plan-2', name: plan.name, description: null, structure: { days: plan.days } }
    return { success: true, data: { id: 'plan-2' } }
  })
})

describe('adjusting the plan with AI', () => {
  it('opens on the plan the page came with, without reading it again', async () => {
    await openSheet()
    expect(getDashboardData).not.toHaveBeenCalled()
  })

  it('closes once the plan is applied, and reopens on the saved plan', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    const { user, reopen, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))

    await expectClosed()
    expect(confirmWorkoutPlan).toHaveBeenCalledTimes(1)

    await reopen()
    await expectWeekOf('Squat')
    expect(within(sheet()).getByText('New plan')).toBeInTheDocument()
    expect(button(text.save)).toBeInTheDocument()
  })

  it('shows and applies the latest of several adjustments that keep the plan name', async () => {
    const { user, adjust } = await openSheet()
    for (const exercise of ['Squat', 'Bench press', 'Deadlift']) {
      previewWorkoutPlan.mockResolvedValueOnce({ success: true, data: weekOf('My plan', exercise) })
      await adjust(`use ${exercise}`)
      await expectWeekOf(exercise)
    }

    await user.click(button(text.applyPlan))

    await expectClosed()
    const applied = confirmWorkoutPlan.mock.calls[0]![0] as PlanPreviewPayload
    expect(applied.days.map((day) => day.exercises[0]!.name)).toEqual(Array(7).fill('Deadlift'))
  })

  it('keeps the current plan when the adjustment fails, and can still be closed', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
    const { user, adjust } = await openSheet()

    await adjust('more legs')

    expect(await screen.findByText(text.aiFailed)).toBeInTheDocument()
    await expectWeekOf('Row')
    expect(button(text.save)).toBeEnabled()

    await user.keyboard('{Escape}')
    await expectClosed()
  })

  it('keeps the first adjustment when a second one fails', async () => {
    previewWorkoutPlan
      .mockResolvedValueOnce({ success: true, data: weekOf('My plan', 'Squat') })
      .mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' })
    const { adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await adjust('even more legs')

    expect(await screen.findByText(text.aiFailed)).toBeInTheDocument()
    await expectWeekOf('Squat')
    expect(button(text.applyPlan)).toBeEnabled()
  })

  it('keeps the adjusted plan on screen when applying it fails, so it can be retried', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    confirmWorkoutPlan.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const { user, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.applyFailed }))
    )
    await expectWeekOf('Squat')

    await user.click(button(text.applyPlan))
    await expectClosed()
    expect(confirmWorkoutPlan.mock.calls[1]).toEqual(confirmWorkoutPlan.mock.calls[0])
  })

  it('says when the applied plan is not active yet, and applies the same one again', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: { ...weekOf('New plan', 'Squat'), id: 'preview-1' } })
    confirmWorkoutPlan.mockResolvedValueOnce({ success: false, error: 'PLAN_NOT_ACTIVE' })
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: en.resilience.planInactiveTitle,
        description: en.resilience.planInactiveDesc,
      })
    )
    expect(toast).not.toHaveBeenCalledWith({ title: text.applied })

    await user.click(button(text.applyPlan))
    await expectClosed()
    expect(confirmWorkoutPlan.mock.calls.map(([plan]) => plan.id)).toEqual(['preview-1', 'preview-1'])
  })

  it('still shows what changed after the answer to applying was lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    confirmWorkoutPlan.mockImplementationOnce(async (plan: PlanPreviewPayload) => {
      current = { id: 'plan-2', name: plan.name, description: null, structure: { days: plan.days } }
      throw new TypeError('Failed to fetch')
    })
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await waitFor(() => expect(getDashboardData).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(button(text.applyPlan)).toBeEnabled())
    expect(within(sheet()).getByText(en.planAdjust.summary(7))).toBeInTheDocument()
    vi.mocked(console.error).mockRestore()
  })

  it('returns to the current plan on Discard, and can then be closed', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.discard))

    await expectWeekOf('Row')
    expect(button(text.save)).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await expectClosed()
    expect(confirmWorkoutPlan).not.toHaveBeenCalled()
  })

  it.each([
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ['the close button', (user: ReturnType<typeof userEvent.setup>) => user.click(button('Close'))],
  ])('drops an unapplied adjustment when closed with %s', async (_how, close) => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, reopen, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await close(user)
    await expectClosed()

    await reopen()
    await expectWeekOf('Row')
    expect(button(text.save)).toBeInTheDocument()
    expect(confirmWorkoutPlan).not.toHaveBeenCalled()
  })
})

describe('without an answer from the server', () => {
  const lost = () => Promise.reject(new TypeError('Failed to fetch'))
  const said = (title: string) =>
    waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ variant: 'destructive', title, description: en.errors.NO_ANSWER })
    )
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('confirm', () => true)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(console.error).mockRestore()
  })

  it('unlocks the sheet after a delete, and reads whether the plan is still there', async () => {
    deletePlan.mockImplementationOnce(lost)
    const { user } = await openSheet()
    await user.click(button(text.deletePlan))
    await said(en.plans.list.deleteFailed)
    expect(button(text.deletePlan)).toBeEnabled()
    await waitFor(() => expect(getDashboardData).toHaveBeenCalledTimes(1))
  })

  it('keeps an adjusted plan that could not be applied', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    confirmWorkoutPlan.mockImplementationOnce(lost)
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await said(text.applyFailed)
    expect(button(text.applyPlan)).toBeEnabled()
    await expectWeekOf('Squat')
    await waitFor(() => expect(getDashboardData).toHaveBeenCalledTimes(1))
  })

  it('keeps hand edits that could not be saved', async () => {
    updatePlanStructure.mockImplementationOnce(lost)
    const { user } = await openSheet()
    await user.click(button(text.editDayAria('Day 1')))
    await user.type(within(sheet()).getByLabelText(text.exerciseName), 'er')
    await user.click(button(text.save))
    await said(text.saveFailed)
    expect(button(text.save)).toBeEnabled()
    expect(within(sheet()).getByLabelText(text.exerciseName)).toHaveValue('Rower')
  })
})

describe('editing the plan by hand', () => {
  const confirm = vi.fn()
  const openDay = (user: ReturnType<typeof userEvent.setup>, name = 'Day 1') =>
    user.click(button(text.editDayAria(name)))
  const rest = () => within(sheet()).getByRole('checkbox', { name: text.restDay })
  const names = () =>
    within(sheet())
      .queryAllByLabelText<HTMLInputElement>(text.exerciseName)
      .map((input) => input.value)

  beforeEach(() => {
    confirm.mockReset().mockReturnValue(true)
    vi.stubGlobal('confirm', confirm)
    updatePlanStructure.mockReset().mockImplementation(async (_id: string, structure: PlanStructure) => {
      current = { ...current, structure }
      return { success: true }
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the exercises when Rest day is ticked and unticked', async () => {
    const { user } = await openSheet()
    await openDay(user)
    await user.click(rest())
    expect(names()).toEqual([])
    await user.click(rest())
    expect(names()).toEqual(['Row'])

    // Nothing is different from the saved plan, so closing needs no warning.
    await user.keyboard('{Escape}')
    await expectClosed()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('warns before closing with unsaved changes, and stays open if told to', async () => {
    const { user } = await openSheet()
    await openDay(user)
    await user.click(rest())

    confirm.mockReturnValueOnce(false)
    await user.keyboard('{Escape}')
    expect(confirm).toHaveBeenCalledWith(text.unsavedConfirm)
    expect(rest()).toBeChecked()
  })

  it('reopens on the saved plan after changes were dropped', async () => {
    const { user, reopen } = await openSheet()
    await openDay(user)
    await user.click(rest())
    await user.click(button('Close'))
    await expectClosed()

    await reopen()
    await expectWeekOf('Row')
    expect(updatePlanStructure).not.toHaveBeenCalled()
  })

  it('reopens on what was just saved, even before the plan is read again', async () => {
    const { user, reopen } = await openSheet()
    await openDay(user)
    const name = within(sheet()).getByLabelText(text.exerciseName)
    await user.clear(name)
    await user.type(name, 'Pull-up')
    getDashboardData.mockImplementation(() => new Promise(() => {}))
    await user.click(button(text.save))
    await expectClosed()
    expect(confirm).not.toHaveBeenCalled()

    await reopen()
    expect(within(sheet()).getByText('Pull-up')).toBeInTheDocument()
  })

  it('warns before an AI adjustment replaces unsaved changes', async () => {
    const { user, adjust } = await openSheet()
    await openDay(user)
    await user.click(rest())
    confirm.mockReturnValueOnce(false)
    await adjust('more legs')
    expect(previewWorkoutPlan).not.toHaveBeenCalled()

    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    await user.type(screen.getByPlaceholderText(text.aiPlaceholder), '{Enter}')
    await expectWeekOf('Squat')
  })

  it('moves exercises with buttons, for touch screens', async () => {
    current.structure = {
      days: weekOf('', 'Row').days.map((day) => ({
        ...day,
        exercises: ['Row', 'Curl', 'Dip'].map((name) => ({ name, sets: 3, reps_min: 8, reps_max: 12, weight: null })),
      })),
    }
    const user = userEvent.setup({ delay: null })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Home initial={dashboard()} />
      </QueryClientProvider>
    )
    await user.click(screen.getByText(en.dashboard.todayPlan.viewWeek))
    await openDay(user)

    expect(button(text.moveUp('Row'))).toBeDisabled()
    expect(button(text.moveDown('Dip'))).toBeDisabled()
    await user.click(button(text.moveDown('Row')))
    expect(names()).toEqual(['Curl', 'Row', 'Dip'])
    await user.click(button(text.moveUp('Dip')))
    expect(names()).toEqual(['Curl', 'Dip', 'Row'])

    await user.click(button(text.save))
    await waitFor(() => expect(updatePlanStructure).toHaveBeenCalledTimes(1))
    const saved = updatePlanStructure.mock.calls[0]![1] as PlanStructure
    expect(saved.days[0]!.exercises.map((e) => e.name)).toEqual(['Curl', 'Dip', 'Row'])
  })
})

describe('a new user without a plan', () => {
  it('starts from a goal: it is written into the plan request, and stays when the first food is logged', async () => {
    const user = userEvent.setup({ delay: null })
    const section = (quiet: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <HomePlanSection info={null} quiet={quiet} roomy={quiet} userId="user-1" />
      </QueryClientProvider>
    )
    const { rerender } = render(section(true))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.dashboard.firstStep.plan })).toBeInTheDocument()

    const goal = en.plans.ai.startGoals[1]!
    await user.click(screen.getByRole('button', { name: goal }))
    expect(screen.getByRole('textbox')).toHaveValue(goal)
    // It comes up under the finger, so a double tap must not send it to the AI.
    const generate = screen.getByRole('button', { name: en.plans.ai.generate })
    expect(generate).toBeEnabled()
    await user.click(generate)
    expect(generateWorkoutPlan).not.toHaveBeenCalled()

    rerender(section(false))
    expect(screen.getByRole('textbox')).toHaveValue(goal)
  })
})
