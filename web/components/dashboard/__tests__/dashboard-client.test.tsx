import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import type { NutritionDayData } from '@/app/actions/history'
import { nutritionRangeKey } from '@/lib/queries/history'
import { addDays, getTodayDate } from '@/lib/utils/date'
import type { UnitChoice } from '@/lib/units'
import { DashboardClient } from '../dashboard-client'

// The meals on the server. Reads and writes below go through this list.
const { db } = vi.hoisted(() => ({ db: { meals: [] as DietLogItem[], loseReply: false } }))

vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: async () => dashboard() }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: async () => ({
    goals: { calories: 2000, protein: 150, carbs: 200, fat: 70 },
    dietLogs: db.meals,
  }),
}))
vi.mock('@/app/actions/food-log', () => ({
  deleteDietLog: async (id: string) => {
    db.meals = db.meals.filter((meal) => meal.id !== id)
    return { success: true }
  },
  updateDietLog: async (id: string, next: DietLogItem) => {
    db.meals = db.meals.map((meal) => (meal.id === id ? next : meal))
    if (db.loseReply) throw new TypeError('Failed to fetch')
    return { success: true }
  },
  saveDietLog: vi.fn(),
}))
vi.mock('@/app/actions/workout-log', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))

// Only the Today card matters here.
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
  return {
  AppShell: ({ children, units }: { children: ReactNode; units?: UnitChoice }) => (
    <div data-testid="shell" data-units={JSON.stringify(units)}>
      <MealPhotoProvider>{children}</MealPhotoProvider>
    </div>
  ),
  }
})
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({
  NutritionTargetsDialog: () => null,
}))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/weekly-activity', () => ({ WeeklyActivity: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/dashboard/home-log-bar', () => ({ HomeLogBar: () => null }))
vi.mock('@/components/history/history-center', () => ({ HistoryCenter: () => null }))

const meal = (id: string, food_name: string, calories: number): DietLogItem => ({
  id,
  food_name,
  calories,
  protein: 10,
  carbs: 20,
  fat: 5,
  logged_at: '2026-12-17T18:00:00.000Z',
})

function dashboard(): DashboardData {
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
    db.meals.reduce((total, m) => total + m[key], 0)
  return {
    date: getTodayDate(),
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    today: {
      total_calories: sum('calories'),
      total_protein: sum('protein'),
      total_carbs: sum('carbs'),
      total_fat: sum('fat'),
      calories_burned: 0,
      workout_duration: 0,
      diet_logs: db.meals,
      workout_logs: [],
    },
  }
}

/** The total beside the calorie line. */
const expectEaten = (calories: string) =>
  waitFor(() => expect(screen.getByTestId('calories-eaten').textContent).toBe(`${calories} eaten`))

async function openTodaysMeals() {
  const user = userEvent.setup({ delay: null })
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
  // A week the Record tab has already loaded.
  const today = getTodayDate()
  const recordWeek = [...nutritionRangeKey, addDays(today, -6), today]
  const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }
  client.setQueryData(recordWeek, { [today]: { goals, dietLogs: db.meals } })
  render(
    <QueryClientProvider client={client}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
  await expectEaten('700')
  await user.click(screen.getByRole('button', { name: /today's meals/i }))
  await within(screen.getByRole('dialog')).findByText('Rice bowl')
  const recordCalories = () =>
    client
      .getQueryData<Record<string, NutritionDayData>>(recordWeek)!
      [today]!.dietLogs.map((log) => log.calories)
  return { user, recordCalories }
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.setSystemTime('2026-07-08T18:00:00Z')
  db.loseReply = false
  db.meals = [meal('m1', 'Rice bowl', 500), meal('m2', 'Two eggs', 200)]
})

it('shows an edit made from the Today list that was stored although its answer was lost', async () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  db.loseReply = true
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
  await user.click(screen.getAllByRole('button', { name: new RegExp(`^${en.nutrition.editAria('Rice bowl')}`) })[0]!)
  await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
  const calories = await screen.findByLabelText(en.logForm.edit.calories)
  await user.clear(calories)
  await user.type(calories, '650')
  await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
  await waitFor(() => expect(screen.getByRole('button', { name: en.common.cancel })).toBeEnabled())
  await expectEaten('700')

  await user.click(screen.getByRole('button', { name: en.common.cancel }))
  await expectEaten('850')
  errorSpy.mockRestore()
})

describe("changing a meal in Today's meals", () => {
  it('updates the calorie line and the Record tab after a delete', async () => {
    const { user, recordCalories } = await openTodaysMeals()
    expect(recordCalories()).toEqual([500, 200])

    await user.click(screen.getByRole('button', { name: en.nutrition.deleteAria('Two eggs') }))

    await expectEaten('500')
    expect(recordCalories()).toEqual([500])
  })

  it('updates the calorie line and the Record tab after an edit', async () => {
    const { user, recordCalories } = await openTodaysMeals()

    await user.click(screen.getByRole('button', { name: new RegExp(`^${en.nutrition.editAria('Rice bowl')}`) }))
    await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
    const calories = await screen.findByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '650')
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))

    await expectEaten('850')
    expect(recordCalories()).toEqual([650, 200])
  })

  it('updates the calorie line and the Record tab after an amount chosen by tap', async () => {
    const { user, recordCalories } = await openTodaysMeals()
    await user.click(screen.getByRole('button', { name: new RegExp(`^${en.nutrition.editAria('Rice bowl')}`) }))
    await user.click(await screen.findByRole('button', { name: en.amounts.portions[0.75] }))
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))

    await expectEaten('575')
    expect(recordCalories()).toEqual([375, 200])
  })
})

it('hands the units of the payload to every page below', () => {
  const units: UnitChoice = { body: 'imperial', gym: 'kg' }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={{ ...dashboard(), units }} />
    </QueryClientProvider>
  )
  expect(JSON.parse(screen.getByTestId('shell').dataset.units!)).toEqual(units)
})
