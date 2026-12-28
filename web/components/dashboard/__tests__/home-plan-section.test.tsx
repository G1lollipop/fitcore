import type { ReactElement } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentPlan, DashboardData, TodayWorkoutInfo } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanPreviewPayload, PlanVersion } from '@/lib/plans/types'
import { useDashboardData } from '@/lib/queries/dashboard'
import { getTodayDate } from '@/lib/utils/date'
import { HomePlanSection } from '../home-plan-section'

const { deletePlan, previewWorkoutPlan, changePlan, generateWorkoutPlan, getDashboardData, toast } = vi.hoisted(() => ({
  deletePlan: vi.fn(),
  previewWorkoutPlan: vi.fn(),
  changePlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
  getDashboardData: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn(), getWorkoutHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan,
  generateWorkoutPlan,
}))
vi.mock('@/app/actions/plans', () => ({
  changePlan,
  deletePlan,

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

// Stands in for the server: an applied change stays in the same plan.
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
  return <HomePlanSection info={data?.todayWorkout ?? null} currentPlan={data?.currentPlan} userId="user-1" />
}

const sheet = () => screen.getByRole('dialog')
const button = (name: string) => within(sheet()).getByRole('button', { name })

/** The sheet lists this exercise on the lines of all seven days. */
const expectWeekOf = (exercise: string) =>
  waitFor(() =>
    expect(
      within(sheet())
        .getAllByRole('button', { name: /^Edit / })
        // Today has a list of its own under the line. Not the list of changes, which has a name.
        .filter((line) =>
          [line, ...line.closest('li')!.querySelectorAll<HTMLElement>('ul:not([aria-label])')].some((part) =>
            within(part).queryByText(exercise)
          )
        )
    ).toHaveLength(7)
  )

const expectClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

async function openSheet() {
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}>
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
    await user.type(screen.getByPlaceholderText(text.aiPlaceholder), `${instruction}{Enter}`)
  }
  return { user, reopen, adjust }
}

beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.setSystemTime('2026-07-08T18:00:00Z')
  vi.clearAllMocks()
  current = { id: 'plan-1', name: 'My plan', description: null, structure: { days: weekOf('', 'Row').days } }
  getDashboardData.mockImplementation(async () => dashboard())
  changePlan.mockImplementation(async (id: string, _from: PlanVersion, to: PlanVersion) => {
    current = { id, name: to.name, description: null, structure: { days: to.days } }
    return { success: true }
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
    expect(changePlan).toHaveBeenCalledTimes(1)

    await reopen()
    await expectWeekOf('Squat')
    expect(within(sheet()).getByText('New plan')).toBeInTheDocument()
    expect(within(sheet()).queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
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
    const applied = changePlan.mock.calls[0]![2] as PlanVersion
    expect(applied.days.map((day) => day.exercises[0]!.name)).toEqual(Array(7).fill('Deadlift'))
  })

  it('keeps the current plan when the adjustment fails, and can still be closed', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
    const { user, adjust } = await openSheet()

    await adjust('more legs')

    expect(await screen.findByText(text.aiFailed)).toBeInTheDocument()
    await expectWeekOf('Row')
    expect(screen.getByPlaceholderText(text.aiPlaceholder)).toBeEnabled()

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
    changePlan.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const { user, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))

    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.applyFailed })))
    await expectWeekOf('Squat')

    await user.click(button(text.applyPlan))
    await expectClosed()
    expect(changePlan.mock.calls[1]).toEqual(changePlan.mock.calls[0])
  })

  it('says when the plan was changed on another device, and overwrites nothing', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    changePlan.mockResolvedValueOnce({ success: false, error: 'PLAN_CHANGED' })
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    current = { ...current, structure: { days: weekOf('', 'Dip').days } }
    await user.click(button(text.applyPlan))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: text.applyFailed,
        description: en.errors.PLAN_CHANGED,
      })
    )
    await user.click(button(text.discard))
    await expectWeekOf('Dip')
  })

  it('asks once more when the answer to applying was lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    changePlan.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await expectClosed()
    expect(changePlan.mock.calls[1]).toEqual(changePlan.mock.calls[0])
    vi.mocked(console.error).mockRestore()
  })

  /** The Undo of the last message about an applied change. */
  const undo = () => {
    const { action } = toast.mock.calls.map(([message]) => message).findLast((message) => message.action)
    ;(action as ReactElement<{ onClick: () => void }>).props.onClick()
  }

  it('applies to the same plan, and Undo brings the one from before back', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('New plan', 'Squat') })
    const { user, reopen, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await expectClosed()
    expect(changePlan.mock.calls[0]![0]).toBe('plan-1')

    undo()
    await waitFor(() => expect(toast).toHaveBeenLastCalledWith({ title: text.undone }))
    const [applied, undone] = changePlan.mock.calls
    expect(undone).toEqual(['plan-1', applied![2], applied![1]])
    await reopen()
    await expectWeekOf('Row')
  })

  it('shows what Undo brought back in the sheet that is open again', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, reopen, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await expectClosed()
    await reopen()
    await expectWeekOf('Squat')
    undo()
    await expectWeekOf('Row')
  })

  it('says why Undo did nothing when the plan was changed since', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await expectClosed()
    changePlan.mockResolvedValueOnce({ success: false, error: 'PLAN_CHANGED' })
    undo()
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith({
        variant: 'destructive',
        title: text.undoFailed,
        description: text.undoChanged,
      })
    )
  })

  it('A26: "undo that" typed after applying shows the plan from before, to apply', async () => {
    previewWorkoutPlan.mockResolvedValueOnce({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, reopen, adjust } = await openSheet()
    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.applyPlan))
    await expectClosed()

    await reopen()
    previewWorkoutPlan.mockResolvedValueOnce({ success: true, noPlan: { kind: 'undo', all: true } })
    await adjust('undo that, I want my old plan back')
    expect(await screen.findByText(en.planAdjust.earlierPlan)).toBeInTheDocument()
    await expectWeekOf('Row')
    await user.click(button(text.applyPlan))
    await expectClosed()
    expect((current.structure as PlanVersion).days[0]!.exercises[0]!.name).toBe('Row')
  })

  it('has nothing to go back to when nothing was applied', async () => {
    previewWorkoutPlan.mockResolvedValueOnce({ success: true, noPlan: { kind: 'undo', all: false } })
    const { adjust } = await openSheet()
    await adjust('undo that')
    expect(await screen.findByText(en.planAdjust.noEarlierPlan)).toBeInTheDocument()
    await expectWeekOf('Row')
  })

  it('returns to the current plan on Discard, and can then be closed', async () => {
    previewWorkoutPlan.mockResolvedValue({ success: true, data: weekOf('My plan', 'Squat') })
    const { user, adjust } = await openSheet()

    await adjust('more legs')
    await expectWeekOf('Squat')
    await user.click(button(text.discard))

    await expectWeekOf('Row')
    expect(within(sheet()).queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await expectClosed()
    expect(changePlan).not.toHaveBeenCalled()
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
    expect(within(sheet()).queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
    expect(changePlan).not.toHaveBeenCalled()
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
    changePlan.mockImplementationOnce(lost).mockImplementationOnce(lost)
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
    changePlan.mockImplementationOnce(lost).mockImplementationOnce(lost)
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
    expect(changePlan).not.toHaveBeenCalled()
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

  it('sends the week it started from, and overwrites nothing when that is not stored any more', async () => {
    const { user, reopen } = await openSheet()
    await openDay(user)
    await user.type(within(sheet()).getByLabelText(text.exerciseName), 'er')
    // Meanwhile, on another device.
    current = { ...current, structure: { days: weekOf('', 'Dip').days } }
    changePlan.mockResolvedValueOnce({ success: false, error: 'PLAN_CHANGED' })
    await user.click(button(text.save))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: text.saveFailed,
        description: en.errors.PLAN_CHANGED,
      })
    )
    const [id, from, to] = changePlan.mock.calls[0] as [string, PlanVersion, PlanVersion]
    expect(id).toBe('plan-1')
    expect(from.days).toEqual(weekOf('', 'Row').days)
    expect([to.name, to.days[0]!.exercises[0]!.name]).toEqual(['My plan', 'Rower'])

    // The edits are still there; closing and opening it shows the other device's week.
    expect(names()).toEqual(['Rower'])
    await user.click(button('Close'))
    await expectClosed()
    await reopen()
    await expectWeekOf('Dip')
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
    await waitFor(() => expect(changePlan).toHaveBeenCalledTimes(1))
    const saved = changePlan.mock.calls[0]![2] as PlanVersion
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
