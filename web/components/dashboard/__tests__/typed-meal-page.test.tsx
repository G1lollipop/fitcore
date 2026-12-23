import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResult } from '@/app/actions/quickLog'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

const { db, mocks } = vi.hoisted(() => ({
  db: { foods: [] as DietLogItem[] },
  mocks: {
    quickLog: vi.fn(),
    updateDietLog: vi.fn(),
    deleteDietLog: vi.fn(),
    restoreDietLog: vi.fn(),
    toast: vi.fn(),
  },
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: async () => dashboard() }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: async () => ({ goals: null, dietLogs: db.foods }),
}))
vi.mock('@/app/actions/logFood', () => ({
  deleteDietLog: mocks.deleteDietLog,
  restoreDietLog: mocks.restoreDietLog,
}))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: mocks.updateDietLog }))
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
  { kind: 'food', id: 'f1', name: 'Two eggs', calories: 140, protein: 12, carbs: 1, fat: 10 },
  {
    kind: 'food',
    id: 'f2',
    name: 'Toast with butter',
    calories: 150,
    protein: 3,
    carbs: 15,
    fat: 9,
  },
  { kind: 'food', id: 'f3', name: 'Coffee', calories: 5, protein: 0, carbs: 1, fat: 0 },
]
const SENTENCE = 'two eggs, toast with butter and a coffee'

function dashboard(): DashboardData {
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
    db.foods.reduce((n, row) => n + row[key], 0)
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
      workout_logs: [],
    },
  }
}

const text = en.dashboard.mealPage
const photo = en.dashboard.photoResult
const page = () => screen.queryByRole('dialog', { name: text.typedTitle })
const inPage = () => within(page()!)
const eaten = () => screen.getByTestId('calories-eaten').textContent
const button = (name: string | RegExp) => inPage().getByRole('button', { name })

function App() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
  )
  return (
    <QueryClientProvider client={client}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
}

async function log(phone = true) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('max-width: 767px'),
  }))
  const user = userEvent.setup({ delay: null })
  render(<App />)
  await user.type(screen.getByLabelText(en.logForm.quick.homeTitle), `${SENTENCE}{Enter}`)
  await waitFor(() => expect(eaten()).toBe('295 eaten'))
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  db.foods = []
  mocks.toast.mockReturnValue({ dismiss: vi.fn() })
  mocks.quickLog.mockImplementation(async () => {
    const logged_at = new Date().toISOString()
    db.foods = items.map((item) => {
      const { id, name, calories, protein, carbs, fat } = item as Extract<
        QuickLogResult,
        { kind: 'food' }
      >
      return { id, food_name: name, calories, protein, carbs, fat, logged_at }
    })
    return { success: true, items, stamp: { date: getTodayDate(), loggedAt: logged_at } }
  })
  mocks.updateDietLog.mockImplementation(async (id: string, next: DietLogItem) => {
    db.foods = db.foods.map((row) => (row.id === id ? { ...row, ...next } : row))
    return { success: true }
  })
  mocks.deleteDietLog.mockImplementation(async (id: string) => {
    const data = db.foods.find((row) => row.id === id)
    db.foods = db.foods.filter((row) => row.id !== id)
    return { success: true, data, date: getTodayDate() }
  })
  mocks.restoreDietLog.mockImplementation(async (data: DietLogItem) => {
    db.foods = [...db.foods, data]
    return { success: true, data }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('three typed foods on a phone', () => {
  it('have a page with every food and the total', async () => {
    const user = await log()
    await waitFor(() => expect(page()).toBeInTheDocument())
    expect(inPage().getByText(`“${SENTENCE}”`)).toBeInTheDocument()
    expect(inPage().getByTestId('meal-total')).toHaveTextContent(`295 kcal ${text.estimate}`)
    for (const { name } of items) expect(button(new RegExp(`^${name}`))).toBeInTheDocument()
    await user.click(button(/^Done/))
    expect(page()).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Edit Coffee/ })).not.toHaveTextContent(
      /AI estimate/
    )
  })

  it('do not cover the words of the next line', async () => {
    let answer!: () => void
    const real = mocks.quickLog.getMockImplementation()!
    mocks.quickLog.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return real()
    })
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 767px'),
    }))
    const user = userEvent.setup({ delay: null })
    render(<App />)
    const bar = screen.getByLabelText(en.logForm.quick.homeTitle)
    await user.type(bar, `${SENTENCE}{Enter}bench`)
    await act(async () => answer())
    await waitFor(() => expect(eaten()).toBe('295 eaten'))
    expect(page()).not.toBeInTheDocument()
    await user.keyboard(' press')
    expect(bar).toHaveValue('bench press')
    await act(async () => mocks.toast.mock.lastCall![0].action.props.onClick())
    expect(page()).toBeInTheDocument()
  })

  it('change one by one, with the same words as a photo', async () => {
    const user = await log()
    await waitFor(() => expect(page()).toBeInTheDocument())
    await user.click(button(/^Two eggs/))
    await user.click(button('Half'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(70))
    expect(button(/^Done/)).toHaveTextContent('Done 225 kcal')
    expect(db.foods[1]!.calories).toBe(150)
  })

  it('can be left out and put back in their place, without a message over the page', async () => {
    const user = await log()
    await waitFor(() => expect(page()).toBeInTheDocument())
    await user.click(button(photo.removeAria('Two eggs')))
    await waitFor(() => expect(db.foods).toHaveLength(2))
    expect(eaten()).toBe('155 eaten')
    expect(button(photo.putBackAria('Two eggs'))).toHaveFocus()
    await user.click(button(photo.putBackAria('Two eggs')))
    await waitFor(() => expect(db.foods).toHaveLength(3))
    expect(eaten()).toBe('295 eaten')
    const names = inPage()
      .getAllByRole('listitem')
      .map((row) => row.textContent)
    expect(names).toEqual(items.map(({ name }) => expect.stringContaining(name)))
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('waits for the delete before it puts a food back', async () => {
    let answer!: () => void
    mocks.deleteDietLog.mockImplementationOnce(async (id: string) => {
      await new Promise<void>((resolve) => (answer = resolve))
      const data = db.foods.find((row) => row.id === id)
      db.foods = db.foods.filter((row) => row.id !== id)
      return { success: true, data, date: getTodayDate() }
    })
    const user = await log()
    await waitFor(() => expect(page()).toBeInTheDocument())
    await user.click(button(photo.removeAria('Coffee')))
    await user.click(button(photo.putBackAria('Coffee')))
    expect(mocks.restoreDietLog).not.toHaveBeenCalled()
    await act(async () => answer())
    await waitFor(() => expect(mocks.restoreDietLog).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(db.foods).toHaveLength(3))
    expect(eaten()).toBe('295 eaten')
  })

  it('are all taken back with Undo', async () => {
    const user = await log()
    await waitFor(() => expect(page()).toBeInTheDocument())
    await user.click(button(en.dashboard.result.undo))
    await waitFor(() => expect(page()).not.toBeInTheDocument())
    expect(db.foods).toEqual([])
  })
})

it('stay in the result beside the log bar on wide screens', async () => {
  await log(false)
  const panel = await screen.findByRole('region', { name: en.dashboard.result.title })
  expect(page()).not.toBeInTheDocument()
  expect(within(panel).getAllByRole('button', { name: /^Change how much you had/ })).toHaveLength(3)
})
