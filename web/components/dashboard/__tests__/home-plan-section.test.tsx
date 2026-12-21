import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentPlan, DashboardData, TodayWorkoutInfo } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanPreviewPayload } from '@/lib/plans/types'
import { useDashboardData } from '@/lib/queries/dashboard'
import { HomePlanSection } from '../home-plan-section'

const { previewWorkoutPlan, confirmWorkoutPlan, getDashboardData, toast } = vi.hoisted(() => ({
  previewWorkoutPlan: vi.fn(),
  confirmWorkoutPlan: vi.fn(),
  getDashboardData: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan,
  confirmWorkoutPlan,
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),
  updatePlanStructure: vi.fn(),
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
  date: '2026-07-08',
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

/** The sheet lists this exercise on all seven days. */
const expectWeekOf = (exercise: string) =>
  waitFor(() => expect(within(sheet()).getAllByText(exercise)).toHaveLength(7))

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

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.aiFailed }))
    )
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

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.aiFailed }))
    )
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
