import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResult } from '@/app/actions/quickLog'
import type { DashboardData, DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

// The server's rows. Every action below reads or writes these.
const { db, mocks } = vi.hoisted(() => ({
  db: { foods: [] as DietLogItem[], workouts: [] as WorkoutLogItem[] },
  mocks: { quickLog: vi.fn(), deleteDietLog: vi.fn(), deleteWorkoutLog: vi.fn(), toast: vi.fn(), getDashboardData: vi.fn() },
}))

vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: mocks.getDashboardData }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: async () => ({
    goals: { calories: 2000, protein: 150, carbs: 200, fat: 70 },
    dietLogs: db.foods,
  }),
}))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: mocks.deleteDietLog }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: mocks.deleteWorkoutLog,
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/updateDietLog', () => ({
  updateDietLog: async (id: string, next: DietLogItem) => {
    db.foods = db.foods.map((row) => (row.id === id ? { ...row, ...next, id } : row))
    return { success: true }
  },
}))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
  return {
    AppShell: ({ children }: { children: ReactNode }) => (
      <MealPhotoProvider>{children}</MealPhotoProvider>
    ),
  }
})
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({
  NutritionTargetsDialog: () => null,
}))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/history/history-center', () => ({ HistoryCenter: () => null }))

const items: QuickLogResult[] = [
  { kind: 'food', id: 'f1', name: 'Eggs on toast', calories: 290, protein: 17, carbs: 28, fat: 12 },
  { kind: 'workout', id: 'w1', name: 'Easy run', sets: null, durationMinutes: 30, caloriesBurned: 270 },
]
const SENTENCE = 'two eggs on toast and a 30 min easy run'

function dashboard(): DashboardData {
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
    db.foods.reduce((total, row) => total + row[key], 0)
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
      diet_logs: db.foods,
      workout_logs: db.workouts,
    },
  }
}

const panel = () => screen.queryByRole('region', { name: en.dashboard.result.title })
const highlighted = () =>
  [...(panel()?.querySelectorAll('p mark') ?? [])].map((mark) => mark.textContent)

async function log(sentence = SENTENCE) {
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}
    >
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
  await user.type(screen.getByLabelText(en.logForm.quick.homeTitle), `${sentence}{Enter}`)
  await waitFor(() => expect(panel()).toBeInTheDocument())
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  db.foods = []
  db.workouts = []
  mocks.getDashboardData.mockImplementation(async () => dashboard())
  mocks.quickLog.mockImplementation(async () => {
    const logged_at = new Date().toISOString()
    db.foods = [
      { id: 'f1', food_name: 'Eggs on toast', calories: 290, protein: 17, carbs: 28, fat: 12, logged_at },
    ]
    db.workouts = [
      { id: 'w1', workout_name: 'Easy run', sets: null, duration_minutes: 30, calories_burned: 270, logged_at },
    ]
    return { success: true, items, stamp: { date: getTodayDate(), loggedAt: logged_at } }
  })
  mocks.deleteDietLog.mockImplementation(async (id: string) => {
    db.foods = db.foods.filter((row) => row.id !== id)
    return { success: true }
  })
  mocks.deleteWorkoutLog.mockImplementation(async (id: string) => {
    db.workouts = db.workouts.filter((row) => row.id !== id)
    return { success: true }
  })
})

describe('Quick Log result on Today', () => {
  it("highlights the matched words in the user's sentence and lists each entry", async () => {
    await log()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(en.dashboard.result.title)
    expect(highlighted()).toEqual(['eggs on toast', 'easy run'])
    const rows = within(panel()!).getAllByRole('button', { name: /AI estimate/ })
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Eggs on toast'),
      expect.stringContaining('Easy run'),
    ])
  })

  it('leaves the sentence plain when an entry is not in it, and still marks the rows', async () => {
    await log('breakfast at the usual place')
    expect(highlighted()).toEqual([])
    expect(within(panel()!).getAllByRole('button', { name: /AI estimate/ })).toHaveLength(2)
  })

  it('stops marking an entry once it has been corrected', async () => {
    const user = await log()
    await user.click(within(panel()!).getByRole('button', { name: /Edit Eggs on toast/ }))
    const calories = await screen.findByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '350')
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))

    await waitFor(() => expect(within(panel()!).getByText('350')).toBeInTheDocument())
    expect(highlighted()).toEqual(['easy run'])
  })

  it('undo deletes every entry with the existing delete actions and closes', async () => {
    const user = await log()
    await user.click(screen.getByRole('button', { name: en.dashboard.result.undo }))

    await waitFor(() => expect(panel()).not.toBeInTheDocument())
    expect(mocks.deleteDietLog).toHaveBeenCalledWith('f1')
    expect(mocks.deleteWorkoutLog).toHaveBeenCalledWith('w1')
    expect(screen.getByTestId('calories-eaten')).toHaveTextContent('0 eaten')
    expect(mocks.toast).not.toHaveBeenCalled()
    // The log and the undo were both applied here: nothing was read back.
    expect(mocks.getDashboardData).not.toHaveBeenCalled()
  })

  it('reads the day again after an undo whose response was lost', async () => {
    // The entry was deleted, but the browser never heard back.
    mocks.deleteDietLog.mockImplementationOnce(async () => {
      db.foods = []
      throw new Error('network down')
    })
    const user = await log()
    await user.click(screen.getByRole('button', { name: en.dashboard.result.undo }))

    await waitFor(() => expect(panel()).not.toBeInTheDocument())
    expect(mocks.getDashboardData).toHaveBeenCalled()
    expect(screen.getByTestId('calories-eaten')).toHaveTextContent('0 eaten')
  })

  it('keeps what undo could not delete on screen and says so', async () => {
    mocks.deleteWorkoutLog.mockResolvedValue({ success: false, error: 'DB_DELETE_FAILED' })
    const user = await log()
    await user.click(screen.getByRole('button', { name: en.dashboard.result.undo }))

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: en.dashboard.result.undoFailed })
      )
    )
    expect(within(panel()!).getByText('Easy run')).toBeInTheDocument()
    expect(within(panel()!).queryByText('Eggs on toast')).not.toBeInTheDocument()
  })

  it('accepting the result returns to the normal page with nothing marked', async () => {
    const user = await log()
    await user.click(screen.getByRole('button', { name: en.dashboard.result.done }))
    expect(panel()).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Edit Eggs on toast/ })).not.toHaveTextContent(
      /AI estimate/
    )
  })
})
