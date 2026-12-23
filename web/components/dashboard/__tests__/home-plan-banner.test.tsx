import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TodayWorkoutInfo } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { createTrainingSession, logSet, saveTrainingSession } from '@/lib/training/session-state'
import { HomePlanSection } from '../home-plan-section'

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn(), getWorkoutHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(),
  confirmWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),
  updatePlanStructure: vi.fn(),
  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
}))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/components/training/training-mode', () => ({ TrainingMode: () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

const info: TodayWorkoutInfo = {
  plan: { id: 'plan-1', name: 'My plan' },
  todayDay: { id: 'day-1', name: 'Day 1', isRestDay: false },
  exercises: [],
}

/** An unfinished workout with one logged set, stored the way the training screen stores it. */
function seedDraft(date: string, dayName: string, { planId = 'plan-1', sets = true } = {}) {
  const opened = createTrainingSession(planId, {
    name: dayName,
    rest_day: false,
    exercises: [{ name: 'Row', sets: 3, reps_min: 8, reps_max: 12, weight: null }],
  })
  const draft = sets ? logSet(opened, 0, 1, 40, 10) : opened
  saveTrainingSession(draft, { userId: 'user-1', planId, dayId: '', date })
}

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HomePlanSection info={info} userId="user-1" />
    </QueryClientProvider>
  )
}

const banner = () => screen.queryByText(en.training.mode.inProgress)

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the in-progress workout banner on Today', () => {
  it("offers today's unfinished workout", async () => {
    vi.setSystemTime(new Date('2026-07-08T18:00:00Z')) // 13:00 in Chicago
    seedDraft('2026-07-08', 'Pull Day')
    renderSection()

    await waitFor(() => expect(banner()).toBeInTheDocument())
    expect(screen.getByText('Pull Day')).toBeInTheDocument()
  })

  it("offers another plan's workout with sets before one that was only opened", async () => {
    vi.setSystemTime(new Date('2026-07-08T18:00:00Z'))
    seedDraft('2026-07-08', 'Old plan day', { planId: 'plan-0' })
    seedDraft('2026-07-08', 'Only opened', { sets: false })
    renderSection()

    expect(await screen.findByText('Old plan day')).toBeInTheDocument()
    expect(screen.queryByText('Only opened')).not.toBeInTheDocument()
    // Neither took the other's place.
    expect(localStorage).toHaveLength(2)
  })

  it("does not offer a workout stored under the next day's date in the afternoon", () => {
    vi.setSystemTime(new Date('2026-07-08T18:00:00Z')) // 13:00 in Chicago, 02:00 on 9 July in Shanghai
    seedDraft('2026-07-09', 'Leg Day')
    renderSection()

    expect(banner()).not.toBeInTheDocument()
  })

  it('does not offer a workout stored under another date', () => {
    vi.setSystemTime(new Date('2026-07-08T13:00:00Z')) // 08:00 in Chicago
    seedDraft('2026-07-07', 'Pull Day')
    seedDraft('2026-07-09', 'Leg Day')
    renderSection()

    expect(banner()).not.toBeInTheDocument()
  })

  const starts = () =>
    screen.queryAllByRole('button', {
      name: new RegExp(`${en.dashboard.todayPlan.startLong}|${en.dashboard.todayPlan.editLong}`),
    })

  it("is the only control while today's own workout is going on", async () => {
    vi.setSystemTime(new Date('2026-07-08T18:00:00Z'))
    seedDraft('2026-07-08', 'Day 1')
    renderSection()

    await waitFor(() => expect(banner()).toBeInTheDocument())
    expect(starts()).toEqual([])
    // It is this workout, so there is no other one to finish first.
    expect(screen.queryByText(en.dashboard.todayPlan.startBlocked)).not.toBeInTheDocument()
    expect(screen.getByText(en.dashboard.todayPlan.viewWeek)).toBeInTheDocument()
  })

  it('leaves Start when nothing is going on', () => {
    renderSection()
    expect(starts()).toHaveLength(1)
  })
})
