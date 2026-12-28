import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { ToastProvider } from '@/components/ui/toast'
import { DashboardClient } from '../dashboard-client'

// The server's rows. Every action below reads or writes these.
const { db, mocks } = vi.hoisted(() => ({
  db: { foods: [] as DietLogItem[] },
  mocks: {
    parseFoodFromPhoto: vi.fn(),
    saveDietLog: vi.fn(),
    updateDietLog: vi.fn(),
    deleteDietLog: vi.fn(),
    restoreDietLog: vi.fn(),
    getDashboardData: vi.fn(),
    toast: vi.fn(),
    quickLog: vi.fn(),
  },
}))
vi.mock('@/app/actions/editWorkoutSets', () => ({
  getWorkoutToEdit: vi.fn(),
  editWorkoutSets: vi.fn(),
}))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({
  parseFoodFromPhoto: mocks.parseFoodFromPhoto,
}))
vi.mock('@/app/actions/food-log', () => ({
  saveDietLog: mocks.saveDietLog,
  updateDietLog: mocks.updateDietLog,
  deleteDietLog: mocks.deleteDietLog,
  restoreDietLog: mocks.restoreDietLog,
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: mocks.getDashboardData }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: async () => ({
    goals: { calories: 2000, protein: 150, carbs: 200, fat: 70 },
    dietLogs: db.foods,
  }),
  getNutritionRange: async (_: string, end: string) => ({
    [end]: { goals: { calories: 2000, protein: 150, carbs: 200, fat: 70 }, dietLogs: db.foods },
  }),
  getWorkoutHistory: async (_: string, end: string) => ({ [end]: [] }),
}))
vi.mock('@/app/actions/workout-log', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/training-history', () => ({
  getWorkoutSets: vi.fn(),
  getExerciseHistory: vi.fn(async () => []),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
// The real one closes with Escape too.
vi.mock('@/components/ai-chat/ai-chat-widget', async () => {
  const { useCoach } = await import('@/components/ai-chat/coach-context')
  const { useEffect } = await import('react')
  const AIChatWidget = () => {
    const { isOpen, close } = useCoach()
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && close()
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }, [close])
    return isOpen ? <aside>The coach</aside> : null
  }
  return { AIChatWidget }
})
vi.mock('@/components/settings/settings-context', () => ({
  SettingsProvider: ({ children }: { children: ReactNode }) => children,
  useSettings: () => ({ open: vi.fn() }),
}))
vi.mock('@/components/layout/account-menu', () => ({ AccountMenu: () => null }))
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({
  NutritionTargetsDialog: () => null,
}))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))

const pageText = en.dashboard.mealPage
const parsed: ParsedMealPhoto = {
  id: 'photo-1',
  food_name: 'Chicken and rice',
  calories: 520,
  protein: 48,
  carbs: 52,
  fat: 12,
  logged_at: '',
  confidence: 0.9,
  fromLabel: false,
  problems: [],
  parts: [
    { name: 'Chicken', calories: 285, protein: 43, carbs: 1, fat: 11 },
    { name: 'Rice', calories: 235, protein: 5, carbs: 51, fat: 1 },
  ],
}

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
      workout_logs: [],
    },
  }
}

beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.setSystemTime('2026-07-08T18:00:00Z')
  vi.clearAllMocks()
  db.foods = []
  window.history.replaceState({ next: 'kept' }, '')
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width: 767px'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  mocks.toast.mockReturnValue({ dismiss: vi.fn() })
  mocks.getDashboardData.mockImplementation(async () => dashboard())
  // The columns are integers: the database refuses a fraction.
  const refused = (item: DietLogItem) =>
    ![item.calories, item.protein, item.carbs, item.fat].every(Number.isInteger)
  mocks.saveDietLog.mockImplementation(async (item: DietLogItem) => {
    if (refused(item)) return { success: false, error: 'DB_INSERT_FAILED' }
    db.foods = [...db.foods, item]
    return { success: true, data: item }
  })
  mocks.updateDietLog.mockReset().mockImplementation(async (id: string, next: DietLogItem) => {
    if (refused(next)) return { success: false, error: 'DB_UPDATE_FAILED' }
    if (!db.foods.some((food) => food.id === id))
      return { success: false, error: 'ORIGINAL_RECORD_GONE' }
    db.foods = db.foods.map((food) => (food.id === id ? { ...food, ...next } : food))
    return { success: true }
  })
  mocks.deleteDietLog.mockImplementation(async (id: string) => {
    db.foods = db.foods.filter((food) => food.id !== id)
    return { success: true }
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100 }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['jpeg']))
  )
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const food = (id: string, food_name: string, meal?: DietLogItem['meal']): DietLogItem => ({
  id,
  food_name,
  calories: 300,
  protein: 20,
  carbs: 30,
  fat: 10,
  logged_at: '2026-07-08T17:00:00.000Z',
  meal,
})
const plate = food('m1', 'Salmon plate', {
  name: 'Salmon plate',
  portion: 1,
  foods: [
    { name: 'Salmon', calories: 200, protein: 18, carbs: 0, fat: 9, portion: 1 },
    { name: 'Rice', calories: 100, protein: 2, carbs: 30, fat: 1, portion: 1 },
  ],
})

function open(...foods: DietLogItem[]) {
  db.foods = foods
  const { container } = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}
    >
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
  return { user: userEvent.setup({ delay: null }), container }
}
type User = ReturnType<typeof open>['user']

const line = () => screen.queryByRole('button', { name: /logged today/ })
const findLine = () => screen.findByRole('button', { name: /logged today/ })
/** An entry in Record. Its list is there from the start, but hidden. */
const entry = (name: string) => screen.findByRole('button', { name: new RegExp(`^Edit ${name}`) })
const dialogs = () => screen.queryAllByRole('dialog')
const tab = (name: string) =>
  screen.getAllByRole('button', { name }).find((button) => button.closest('nav.fixed'))!
const popped = () =>
  new Promise((done) => window.addEventListener('popstate', done, { once: true }))
/** The phone's Back, once the browser has got there. */
const back = async () => {
  const gone = popped()
  window.history.back()
  await gone
}
const toRecord = async (user: User) => {
  await user.click(await findLine())
  expect(line()).toBeNull()
}
const backToToday = async () => {
  await back()
  expect(await findLine()).toBeInTheDocument()
  // Nothing of the visit is left: the next Back is the browser's own.
  await waitFor(() => expect(window.history.state).toEqual({ next: 'kept' }))
}

describe('Back from Record', () => {
  it('closes the page of a stored meal first', async () => {
    const { user } = open(plate)
    await toRecord(user)
    await user.click(await entry('Salmon plate'))
    expect(dialogs()).toHaveLength(1)
    await back()
    await waitFor(() => expect(dialogs()).toHaveLength(0))
    expect(line()).toBeNull()
    await backToToday()
  })

  it('closes one thing at a time', async () => {
    const { user } = open(plate)
    await toRecord(user)
    await user.click(await entry('Salmon plate'))
    await user.click(screen.getByRole('button', { name: en.amounts.editNumbers }))
    await screen.findByLabelText(en.logForm.edit.calories)
    await back()
    await waitFor(() => expect(screen.queryByLabelText(en.logForm.edit.calories)).toBeNull())
    expect(dialogs()).toHaveLength(1)
    await back()
    await waitFor(() => expect(dialogs()).toHaveLength(0))
    expect(line()).toBeNull()
    await backToToday()
  })

  it('closes the coach first, however often it was opened', async () => {
    const { user } = open(plate)
    await toRecord(user)
    for (let i = 0; i < 4; i++) {
      await user.click(tab(en.nav.coach))
      expect(screen.getByText('The coach')).toBeInTheDocument()
      await back()
      await waitFor(() => expect(screen.queryByText('The coach')).toBeNull())
      expect(line()).toBeNull()
    }
    await backToToday()
  })

  it('is not closed by the way out of the last visit', async () => {
    const { user } = open(plate)
    await toRecord(user)
    const gone = popped()
    // Both before the browser has gone back.
    fireEvent.click(tab(en.nav.dashboard))
    fireEvent.click(line()!)
    await gone
    expect(window.history.state).toMatchObject({ recordVisit: 3 })
    expect(line()).toBeNull()
    await backToToday()
  })
})

describe('a meal of today, opened from Record', () => {
  const close = (user: User) =>
    user.click(screen.getByRole('button', { name: en.dashboard.mealPage.close }))

  it('has its photo and "Tell the AI" as long as the app is open', async () => {
    mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: parsed })
    const { user, container } = open()
    await user.click(screen.getByRole('button', { name: en.logForm.photo.note.camera }))
    await user.upload(
      container.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(['x'], 'meal.jpg', { type: 'image/jpeg' })
    )
    await waitFor(() => expect(dialogs()).toHaveLength(1))
    await close(user)
    await toRecord(user)
    await user.click(await entry('Chicken and rice'))
    const page = within(await screen.findByRole('dialog'))
    expect(page.getAllByRole('button', { name: /tell the ai/i })[0]).toBeInTheDocument()
  })

  it('has all foods of its sentence', async () => {
    mocks.quickLog.mockImplementation(async () => {
      db.foods = ['Eggs', 'Toast', 'Coffee'].map((name, i) => food(`f${i}`, name))
      return {
        success: true,
        items: db.foods.map(({ id, food_name: name, calories, protein, carbs, fat }) => ({
          kind: 'food',
          id,
          name,
          calories,
          protein,
          carbs,
          fat,
        })),
      }
    })
    const { user } = open()
    await user.type(screen.getByLabelText(en.logForm.quick.homeTitle), 'eggs, toast, coffee{Enter}')
    await waitFor(() => expect(dialogs()).toHaveLength(1))
    await close(user)
    await toRecord(user)
    await user.click(await entry('Toast'))
    const page = within(
      await screen.findByRole('dialog', { name: en.dashboard.mealPage.typedTitle })
    )
    for (const name of ['Eggs', 'Toast', 'Coffee']) expect(page.getByText(name)).toBeInTheDocument()
  })
})

describe('the line on Today', () => {
  it('can be tapped at once after Record, but not in the first moment after a result', async () => {
    const { user } = open(plate)
    const first = await findLine()
    expect(first).toHaveClass('animate-arrive')
    // jsdom has no AnimationEvent, so React listens for the prefixed name here.
    fireEvent(first, new Event('webkitAnimationEnd', { bubbles: true }))
    await toRecord(user)
    await back()
    expect(await findLine()).not.toHaveClass('animate-arrive')
  })

  it('follows a delete in Record, and its Undo', async () => {
    const { user } = open(plate, food('b', 'Banana'))
    expect(line()).toHaveAccessibleName(/^2 logged today.*Banana/)
    await toRecord(user)
    await user.click(await screen.findByRole('button', { name: en.nutrition.deleteAria('Banana') }))
    await back()
    expect(await findLine()).toHaveAccessibleName(/^1 logged today.*Salmon plate/)

    mocks.restoreDietLog.mockImplementation(async (log: DietLogItem) => {
      db.foods = [...db.foods, log]
      return { success: true, data: log }
    })
    const { action } = mocks.toast.mock.calls.at(-1)![0]
    render(<ToastProvider>{action}</ToastProvider>)
    await user.click(screen.getByRole('button', { name: /undo/i }))
    await waitFor(() => expect(line()).toHaveAccessibleName(/^2 logged today.*Banana/))
  })

  it('comes back as it was when a result is undone', async () => {
    const eggs = food('e', 'Eggs')
    mocks.quickLog.mockImplementation(async () => {
      db.foods = [...db.foods, eggs]
      const { id, food_name: name, calories, protein, carbs, fat } = eggs
      return { success: true, items: [{ kind: 'food', id, name, calories, protein, carbs, fat }] }
    })
    const { user } = open(plate)
    await user.type(screen.getByLabelText(en.logForm.quick.homeTitle), 'eggs{Enter}')
    await user.click(await screen.findByRole('button', { name: en.dashboard.result.undo }))
    expect(await findLine()).toHaveAccessibleName(/^1 logged today.*Salmon plate/)
  })
})
