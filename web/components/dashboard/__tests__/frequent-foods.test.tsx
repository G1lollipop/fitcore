import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { Toaster } from '@/components/ui/toaster'
import { toast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { addDays } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

// The server's food rows. The real Today and Record run on these.
type Row = DietLogItem & { date: string }
const { db, mocks } = vi.hoisted(() => ({
  db: { rows: [] as (import('@/app/actions/types').DietLogItem & { date: string })[], historyDown: false },
  mocks: {
    saveDietLog: vi.fn(),
    deleteDietLog: vi.fn(),
    quickLog: vi.fn(),
    getDashboardData: vi.fn(),
    getNutritionRange: vi.fn(),
  },
}))
vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/food-log', () => ({
  saveDietLog: mocks.saveDietLog,
  deleteDietLog: mocks.deleteDietLog,
  updateDietLog: vi.fn(),
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: mocks.getDashboardData }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(async () => null),
  getNutritionRange: mocks.getNutritionRange,
  getWorkoutHistory: vi.fn(async () => ({})),
}))
vi.mock('@/app/actions/workout-log', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: vi.fn() }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/meal/meal-photo-context')
  return { AppShell: ({ children }: { children: ReactNode }) => <MealPhotoProvider>{children}</MealPhotoProvider> }
})
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({ NutritionTargetsDialog: () => null }))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/weekly-activity', () => ({ WeeklyActivity: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))

const text = en.logForm.frequent
const today = '2026-07-08'
const row = (id: string, back: number, food_name: string, calories: number): Row => ({
  id,
  date: addDays(today, -back),
  food_name,
  calories,
  protein: 12,
  carbs: 30,
  fat: 6,
  logged_at: `${addDays(today, -back)}T18:00:00.000Z`,
})
const eatenToday = () => db.rows.filter((r) => r.date === today)
const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }

function dashboard(): DashboardData {
  const logs = eatenToday()
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') => logs.reduce((n, r) => n + r[key], 0)
  return {
    date: today,
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    failed: [],
    today: {
      total_calories: sum('calories'),
      total_protein: sum('protein'),
      total_carbs: sum('carbs'),
      total_fat: sum('fat'),
      calories_burned: 0,
      workout_duration: 0,
      diet_logs: logs,
      workout_logs: [],
    },
  }
}

/** Stores a row once per id, as the real action does. */
const store = async (item: DietLogItem, date: string) => {
  if (!db.rows.some((r) => r.id === item.id)) db.rows.push({ ...item, date })
  return { success: true, data: item }
}
/** Stored, but the answer never arrives. */
const storeAndLose = async (item: DietLogItem, date: string) => {
  await store(item, date)
  throw new Error('Failed to fetch')
}

let user = 0
async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  render(
    <QueryClientProvider client={client}>
      <DashboardClient userId={`user-${++user}`} userName="Sam" initialDashboardData={dashboard()} />
      <Toaster />
    </QueryClientProvider>
  )
  await wait(50) // Record's week has been read
  return client
}
const chips = () => screen.queryByRole('group', { name: text.title })
const chip = (name: RegExp) => within(chips()!).getByRole('button', { name })
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** Ends the double-tap pause as well. */
const tap = async (name: RegExp) => {
  fireEvent.click(chip(name))
  await wait(1100)
}
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await wait(1100)
}
const eaten = () => screen.getByTestId('calories-eaten').textContent
const example = () => screen.queryByRole('button', { name: '2 eggs' })

beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(`${today}T18:00:00Z`) })
  Element.prototype.hasPointerCapture = () => false
  db.historyDown = false
  db.rows = [
    row('p1', 1, 'Oatmeal', 420),
    row('p2', 2, 'oatmeal ', 400),
    row('p3', 1, 'Chicken rice', 640),
    row('t1', 0, 'Coffee', 5),
  ]
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.getDashboardData.mockImplementation(async () => dashboard())
  mocks.getNutritionRange.mockImplementation(async (start: string, end: string) => {
    if (db.historyDown) return {}
    const days: Record<string, { goals: typeof goals; dietLogs: DietLogItem[] }> = {}
    for (let d = start; d <= end; d = addDays(d, 1)) days[d] = { goals, dietLogs: db.rows.filter((r) => r.date === d) }
    return days
  })
  mocks.saveDietLog.mockImplementation(store)
  mocks.deleteDietLog.mockImplementation(async (id: string) => {
    const found = db.rows.some((r) => r.id === id)
    db.rows = db.rows.filter((r) => r.id !== id)
    return found ? { success: true } : { success: false, error: 'RECORD_NOT_FOUND' }
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  act(() => toast({}).dismiss())
  vi.advanceTimersByTime(20_000)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('frequent foods on Today', () => {
  it('logs a food again with one tap, at its last values, without AI or another read', async () => {
    await open()
    expect(
      within(chips()!)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'))
    ).toEqual([text.logAria('Oatmeal', 420), text.logAria('Chicken rice', 640)])
    const reads = mocks.getNutritionRange.mock.calls.length
    let answer!: () => void
    mocks.saveDietLog.mockImplementationOnce(async (item, date) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return store(item, date)
    })
    fireEvent.click(chip(/oatmeal/i))
    // At once, before the server has answered; the confirmation waits for it.
    await waitFor(() => expect(eaten()).toBe('425 eaten'))
    expect(screen.queryByText(en.logForm.quick.logged)).not.toBeInTheDocument()
    await act(async () => answer())

    expect(screen.getByText(en.logForm.quick.logged)).toBeInTheDocument()
    expect(screen.getAllByText((_, el) => el?.textContent === 'Oatmeal · 420\u00a0kcal').length).toBeGreaterThan(0)
    expect(eatenToday()).toHaveLength(2)
    expect(eatenToday()[1]).toMatchObject({ food_name: 'Oatmeal', calories: 420, protein: 12, carbs: 30, fat: 6 })
    expect(eaten()).toBe('425 eaten')
    expect(mocks.quickLog).not.toHaveBeenCalled()
    expect(mocks.getDashboardData).not.toHaveBeenCalled()
    expect(mocks.getNutritionRange).toHaveBeenCalledTimes(reads)
  })

  it('takes a double tap as one, and a later tap as a second portion', async () => {
    await open()
    fireEvent.click(chip(/oatmeal/i))
    fireEvent.click(chip(/oatmeal/i))
    await wait(500) // the first is saved by now
    fireEvent.click(chip(/oatmeal/i))
    await wait(600)
    expect(eatenToday()).toHaveLength(2)

    await tap(/oatmeal/i)
    expect(eatenToday()).toHaveLength(3)
    expect(eaten()).toBe('845 eaten')
  })

  it('Undo removes only the entry it belongs to', async () => {
    await open()
    await tap(/oatmeal/i)
    const first = eatenToday()[1]!.id
    await tap(/oatmeal/i)
    await press(text.undo)
    expect(eatenToday().map((r) => r.id)).toEqual(['t1', first])
    expect(eaten()).toBe('425 eaten')
    expect(screen.getByText(text.removed)).toBeInTheDocument()
  })

  it('puts the entry back and says so when Undo fails', async () => {
    await open()
    await tap(/oatmeal/i)
    mocks.deleteDietLog.mockResolvedValue({ success: false, error: 'DB_DELETE_FAILED' })
    await press(text.undo)
    expect(screen.getByText(text.undoFailed)).toBeInTheDocument()
    expect(eaten()).toBe('425 eaten')
  })

  it('sends the same entry again by itself when an answer is lost', async () => {
    mocks.saveDietLog.mockImplementationOnce(storeAndLose)
    await open()
    await tap(/oatmeal/i)
    expect(eatenToday()).toHaveLength(2)
    expect(eaten()).toBe('425 eaten')
    expect(screen.getByText(en.logForm.quick.logged)).toBeInTheDocument()
  })

  it.each(['Retry', 'another tap on the food'])('never logs twice when both answers are lost, then %s', async (how) => {
    mocks.saveDietLog.mockImplementationOnce(storeAndLose).mockImplementationOnce(storeAndLose)
    await open()
    await tap(/oatmeal/i)
    expect(screen.getByText(text.failedTitle)).toBeInTheDocument()
    expect(eaten()).toBe('5 eaten')

    if (how === 'Retry') await press(en.logForm.quick.retry)
    else await tap(/oatmeal/i)
    expect(eatenToday()).toHaveLength(2)
    expect(eaten()).toBe('425 eaten')
    expect(new Set(mocks.saveDietLog.mock.calls.map(([item]) => item.id)).size).toBe(1)

    // Settled: the next tap is a new portion.
    await tap(/oatmeal/i)
    expect(eatenToday()).toHaveLength(3)
  })

  it('takes the food off the totals and offers Retry when the server refuses', async () => {
    mocks.saveDietLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    await open()
    await tap(/oatmeal/i)
    expect(eaten()).toBe('5 eaten')
    expect(eatenToday()).toHaveLength(1)
    await press(en.logForm.quick.retry)
    expect(eatenToday()).toHaveLength(2)
  })

  it('keeps the entry when a read that began before the save replaces the list', async () => {
    const client = await open()
    mocks.saveDietLog.mockImplementationOnce(async (item, date) => {
      await client.refetchQueries({ queryKey: ['dashboard'] })
      expect(client.getQueryData<DashboardData>(['dashboard', 'today'])!.today!.diet_logs).toHaveLength(1)
      return store(item, date)
    })
    await tap(/oatmeal/i)
    expect(eatenToday()).toHaveLength(2)
    expect(eaten()).toBe('425 eaten')
  })
})

describe('the order of frequent foods', () => {
  it('stands still while the page is in view, and follows the hour when it is shown again', async () => {
    const at = (r: Row, time: string) => ({ ...r, logged_at: `${r.date}T${time}Z` })
    db.rows = [
      at(row('p1', 1, 'Oatmeal', 420), '13:30:00'),
      at(row('p2', 1, 'Chicken rice', 640), '18:30:00'),
      at(row('p3', 2, 'Chicken rice', 640), '18:30:00'),
    ]
    const first = () => within(chips()!).getAllByRole('button')[0]!.textContent
    vi.setSystemTime(`${today}T14:00:00Z`)
    await open()
    expect(first()).toContain('Oatmeal')

    vi.setSystemTime(`${today}T18:59:30Z`)
    await wait(120_000)
    expect(first()).toContain('Oatmeal')

    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(first()).toContain('Chicken rice')
  })
})

describe('without a usable history', () => {
  const emptyDay = () => (db.rows = db.rows.filter((r) => r.date !== today))

  it('shows the examples to a new user, only while the day is empty', async () => {
    db.rows = []
    await open()
    expect(example()).toBeInTheDocument()
    expect(chips()).not.toBeInTheDocument()
  })

  it('shows nothing extra to a new user who has logged today', async () => {
    db.rows = eatenToday()
    await open()
    expect(example()).not.toBeInTheDocument()
    expect(chips()).not.toBeInTheDocument()
  })

  it("replaces the examples with the user's own foods", async () => {
    emptyDay()
    await open()
    expect(example()).not.toBeInTheDocument()
    expect(chips()).toBeInTheDocument()
  })

  it('falls back quietly when the week cannot be read, and logging still works', async () => {
    emptyDay()
    db.historyDown = true
    mocks.quickLog.mockResolvedValue({ success: true, items: [] })
    await open()
    expect(chips()).not.toBeInTheDocument()
    expect(screen.queryByText(text.failedTitle)).not.toBeInTheDocument()
    fireEvent.click(example()!)
    await wait(100)
    expect(mocks.quickLog).toHaveBeenCalledWith('2 eggs', expect.any(String))
  })

  it('shows neither while the week is still loading', async () => {
    emptyDay()
    mocks.getNutritionRange.mockReturnValue(new Promise(() => {}))
    await open()
    expect(example()).not.toBeInTheDocument()
    expect(chips()).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: en.logForm.quick.homeTitle })).toBeEnabled()
  })
})
