import { render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardData } from '@/app/actions/types'
import userEvent from '@testing-library/user-event'
import { getTodayDate, weekdayIndex } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: () => new Promise(() => {}) }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(),
  getNutritionRange: async () => ({}),
  getWorkoutHistory: async () => ({}),
}))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn(), restoreDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/estimateFood', () => ({ estimateFood: vi.fn() }))
vi.mock('@/app/actions/logWorkout', () => ({
  createWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
  restoreWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/editWorkoutSets', () => ({
  getWorkoutToEdit: vi.fn(),
  editWorkoutSets: vi.fn(),
}))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),
  updatePlanStructure: vi.fn(),
  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
  changePlan: vi.fn(),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/components/training/training-mode', () => ({ TrainingMode: () => null }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
  return {
    AppShell: ({
      children,
      phoneTitle,
      onNavChange,
    }: {
      children: ReactNode
      phoneTitle?: ReactNode
      onNavChange: (id: string) => void
    }) => (
      <MealPhotoProvider>
        <header>{phoneTitle}</header>
        <button onClick={() => onNavChange('dashboard')}>Tab Today</button>
        <button onClick={() => onNavChange('nutrition')}>Tab Record</button>
        {children}
      </MealPhotoProvider>
    ),
  }
})
vi.mock('@/components/dashboard/home-log-bar', () => ({ HomeLogBar: () => null }))
vi.mock('@/components/dashboard/weekly-activity', () => ({ WeeklyActivity: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/history/history-center', () => ({
  HistoryCenter: ({ todayVisits }: { todayVisits?: number }) => <p>Record, visit {todayVisits}</p>,
}))

const names = ['Bench press', 'Overhead press', 'Dips', 'Lateral raise']

function dashboard(foods: number): DashboardData {
  const today = getTodayDate()
  const day = {
    name: 'Push',
    rest_day: false,
    exercises: names.map((name) => ({ name, sets: 3, reps_min: 8, reps_max: 10, weight: 40 })),
  }
  const rest = { name: 'Rest', rest_day: true, exercises: [] }
  return {
    date: today,
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    today: {
      total_calories: foods * 100,
      total_protein: 0,
      total_carbs: 0,
      total_fat: 0,
      calories_burned: 0,
      workout_duration: 0,
      workout_logs: [],
      diet_logs: Array.from({ length: foods }, (_, i) => ({
        id: `f${i}`,
        food_name: `Food ${i}`,
        calories: 100,
        protein: 0,
        carbs: 0,
        fat: 0,
        logged_at: `${today}T18:00:00.000Z`,
      })),
    },
    currentPlan: {
      id: 'plan-1',
      name: 'My plan',
      description: null,
      structure: {
        days: Array.from({ length: 7 }, (_, i) => (i === weekdayIndex(today) ? day : rest)),
      },
    },
    todayWorkout: {
      plan: { id: 'plan-1', name: 'My plan' },
      todayDay: { id: 'd', name: 'Push', isRestDay: false },
      exercises: names.map((name) => ({
        id: name,
        text: name,
        exerciseName: name,
        sets: 3,
        repsMin: 8,
        repsMax: 10,
        weight: 40,
      })),
    },
  }
}

const open = (foods: number) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard(foods)} />
    </QueryClientProvider>
  )
  return userEvent.setup({ delay: null })
}
const line = () => screen.queryByRole('button', { name: /logged today/ })
const record = () => screen.queryByText(/^Record, visit/)

beforeEach(() => window.history.replaceState({ next: 'kept' }, ''))

describe('the line for what is logged today', () => {
  it('says how much there is, the last entry and where it leads', () => {
    open(3)
    expect(line()).toHaveAccessibleName(/^3 logged today\.\s?Last: Food 2, .+\. Open in Record$/)
  })

  it('is not there on an empty day', () => {
    open(0)
    expect(line()).toBeNull()
  })

  it('opens Record, and Back returns to Today', async () => {
    const user = open(2)
    await user.click(line()!)
    expect(record()).toHaveTextContent('Record, visit 1')
    // Next.js keeps its own state there and reloads the page without it.
    expect(window.history.state).toMatchObject({ next: 'kept', recordVisit: true })
    window.history.back()
    await waitFor(() => expect(line()).toBeInTheDocument())
  })

  it('leaves no step behind when a tab leads back, and shows today at each visit', async () => {
    const user = open(2)
    await user.click(line()!)
    await user.click(screen.getByRole('button', { name: 'Tab Today' }))
    await waitFor(() => expect(window.history.state).toEqual({ next: 'kept' }))
    await waitFor(() => expect(line()).toBeInTheDocument())
    await user.click(line()!)
    expect(record()).toHaveTextContent('Record, visit 2')
  })

  it('is not what the Record tab does: Back does not lead from there to Today', async () => {
    const user = open(2)
    await user.click(screen.getByRole('button', { name: 'Tab Record' }))
    expect(record()).toHaveTextContent('Record, visit 0')
    expect(window.history.state).toEqual({ next: 'kept' })
  })

  it('closes a dialog over Record before it leaves', async () => {
    const user = open(2)
    await user.click(line()!)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.dataset.state = 'open'
    document.body.append(dialog)
    const closed = vi.fn(() => dialog.remove())
    document.addEventListener('keydown', closed, { once: true })
    window.history.back()
    await waitFor(() => expect(closed).toHaveBeenCalledOnce())
    expect(record()).toBeInTheDocument()
    window.history.back()
    await waitFor(() => expect(line()).toBeInTheDocument())
  })
})

it('has the date in the header on Today only', async () => {
  const user = open(1)
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('heading', { level: 1 })).toHaveTextContent(/day, /)
  await user.click(screen.getByRole('button', { name: 'Tab Record' }))
  expect(header.queryByRole('heading')).toBeNull()
})
