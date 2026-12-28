import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import type { DashboardData } from '@/app/actions/types'
import { getTodayDate, weekdayIndex } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: () => new Promise(() => {}) }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(),
  getNutritionRange: async () => ({}),
  getWorkoutHistory: async () => ({}),
}))
vi.mock('@/app/actions/food-log', () => ({
  deleteDietLog: vi.fn(),
  restoreDietLog: vi.fn(),
  updateDietLog: vi.fn(),
  saveDietLog: vi.fn(),
}))
vi.mock('@/app/actions/estimateFood', () => ({ estimateFood: vi.fn() }))
vi.mock('@/app/actions/workout-log', () => ({
  createWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
  restoreWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ previewWorkoutPlan: vi.fn(), generateWorkoutPlan: vi.fn() }))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(),
  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
  changePlan: vi.fn(),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/components/training/training-mode', () => ({ TrainingMode: () => null }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/meal/meal-photo-context')
  return { AppShell: ({ children }: { children: ReactNode }) => <MealPhotoProvider>{children}</MealPhotoProvider> }
})
vi.mock('@/components/dashboard/home-log-bar', () => ({ HomeLogBar: () => null }))
vi.mock('@/components/dashboard/weekly-activity', () => ({ WeeklyActivity: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/history/history-center', () => ({ HistoryCenter: () => null }))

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
      structure: { days: Array.from({ length: 7 }, (_, i) => (i === weekdayIndex(today) ? day : rest)) },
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

/** The training block and what the page puts around it. */
function training(foods: number) {
  const { unmount } = render(
    <QueryClientProvider client={new QueryClient()}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard(foods)} />
    </QueryClientProvider>
  )
  const block = screen.getByRole('region', { name: 'Training' })
  const found = { html: block.outerHTML, around: block.parentElement!.className, text: block.textContent }
  unmount()
  return found
}

it('shows the same workout the same way with nothing, one food and many logged', () => {
  const none = training(0)
  for (const name of names) expect(none.text).toContain(name)
  expect(none.text).toContain('4 exercises')
  expect(training(1)).toEqual(none)
  expect(training(12)).toEqual(none)
  // It keeps its own height: the list of foods is what gives way.
  expect(none.around.split(' ')).toContain('shrink-0')
  expect(none.around).not.toMatch(/flex-\[|max-h|min-h/)
})
