import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  mocks: { quickLog: vi.fn(), updateDietLog: vi.fn(), deleteDietLog: vi.fn(), deleteWorkoutLog: vi.fn(), toast: vi.fn(), getDashboardData: vi.fn() },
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
  mocks.updateDietLog.mockReset().mockImplementation(async (id: string, next: DietLogItem) => {
    db.foods = db.foods.map((row) => (row.id === id ? { ...row, ...next, id } : row))
    return { success: true }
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
    expect(screen.getByRole('heading', { level: 2, name: en.dashboard.result.title })).toBeInTheDocument()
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
    await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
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

describe('how much of a typed food was eaten', () => {
  const portion = (n: number) =>
    within(panel()!).getByRole('button', { name: n === 1 ? en.amounts.asWas : en.amounts.portionAria(n) })
  const eaten = () => screen.getByTestId('calories-eaten').textContent

  it('scales from the logged values however often it is tapped, without AI, and stays unchecked', async () => {
    const user = await log()
    expect(portion(1)).toHaveAttribute('aria-pressed', 'true')
    for (const n of [0.5, 1.5, 0.5]) await user.click(portion(n))
    expect(eaten()).toBe('145 eaten')
    await waitFor(() =>
      expect(db.foods[0]).toMatchObject({ food_name: 'Eggs on toast', calories: 145, protein: 9, carbs: 14, fat: 6 })
    )
    expect(highlighted()).toEqual(['eggs on toast', 'easy run'])
    await user.click(portion(2))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 580, protein: 34, carbs: 56, fat: 24 }))
    await user.click(portion(1))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 290, protein: 17, carbs: 28, fat: 12 }))
    expect(mocks.quickLog).toHaveBeenCalledTimes(1)
    // A day and time are only ever sent from the editor, so the entry stays where it is.
    expect(mocks.updateDietLog.mock.calls.every((call) => call.length === 2)).toBe(true)
  })

  it('goes back to the last saved amount when saving fails, and says so', async () => {
    const user = await log()
    await user.click(portion(2))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(580))
    mocks.updateDietLog.mockResolvedValue({ success: false, error: 'DB_UPDATE_FAILED' })
    await user.click(portion(0.5))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: en.dashboard.photoResult.saveFailed })
      )
    )
    await waitFor(() => expect(eaten()).toBe('580 eaten'))
    expect(portion(2)).toHaveAttribute('aria-pressed', 'true')
    // And the next tap still counts from what was logged.
    mocks.updateDietLog.mockResolvedValue({ success: true })
    await user.click(portion(1.5))
    expect(eaten()).toBe('435 eaten')
  })

  /** The server stores the next change, but no answer comes back, not even to the second try. */
  const loseAnswer = () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let i = 0; i < 2; i++) {
      mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
        db.foods = db.foods.map((row) => (row.id === id ? { ...row, ...next, id } : row))
        throw new TypeError('Failed to fetch')
      })
    }
  }

  it('recognises an amount that was stored although its answer was lost', async () => {
    const user = await log()
    loseAnswer()
    await user.click(portion(2))
    await waitFor(() => expect(mocks.getDashboardData).toHaveBeenCalled())
    await waitFor(() => expect(eaten()).toBe('580 eaten'))
    expect(portion(2)).toHaveAttribute('aria-pressed', 'true')

    await user.click(portion(2))
    expect(mocks.updateDietLog).toHaveBeenCalledTimes(2)
    expect(db.foods[0]!.calories).toBe(580)
    await user.click(portion(1))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 290, protein: 17, carbs: 28, fat: 12 }))
    expect(eaten()).toBe('290 eaten')
  })

  it('still recognises it after a second change that never arrived', async () => {
    const user = await log()
    // The day cannot be read in between either.
    mocks.getDashboardData.mockResolvedValue(null)
    loseAnswer()
    await user.click(portion(2))
    await waitFor(() => expect(portion(1)).toHaveAttribute('aria-pressed', 'true'))
    mocks.updateDietLog.mockRejectedValueOnce(new TypeError('x')).mockRejectedValueOnce(new TypeError('x'))
    mocks.getDashboardData.mockImplementation(async () => dashboard())
    await user.click(portion(0.5))
    await waitFor(() => expect(eaten()).toBe('580 eaten'))
    expect(portion(2)).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the next amount when the read after a lost answer lands while it is saved', async () => {
    const user = await log()
    let read!: () => void
    mocks.getDashboardData.mockImplementationOnce(async () => {
      const stored = dashboard()
      await new Promise<void>((resolve) => (read = resolve))
      return stored
    })
    loseAnswer()
    await user.click(portion(2))
    await waitFor(() => expect(read).toBeDefined())
    let answer!: () => void
    mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
      await new Promise<void>((resolve) => (answer = resolve))
      db.foods = db.foods.map((row) => (row.id === id ? { ...row, ...next, id } : row))
      return { success: true }
    })
    await user.click(portion(1.5))
    read()
    await waitFor(() => expect(eaten()).toBe('580 eaten'))
    answer()
    await waitFor(() => expect(eaten()).toBe('435 eaten'))
    expect(portion(1.5)).toHaveAttribute('aria-pressed', 'true')
    expect(db.foods[0]!.calories).toBe(435)
  })

  it('undo waits for an amount still being saved', async () => {
    const user = await log()
    let answer!: () => void
    mocks.updateDietLog.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return { success: true }
    })
    await user.click(portion(2))
    await user.click(screen.getByRole('button', { name: en.dashboard.result.undo }))
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()
    answer()
    await waitFor(() => expect(panel()).not.toBeInTheDocument())
    expect(db.foods).toEqual([])
    expect(eaten()).toBe('0 eaten')
  })

  it('counts from the new numbers after an edit by hand', async () => {
    const user = await log()
    await user.click(portion(2))
    await user.click(within(panel()!).getByRole('button', { name: /Edit Eggs on toast/ }))
    await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
    fireEvent.change(await screen.findByLabelText(en.logForm.edit.calories), { target: { value: '300' } })
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(eaten()).toBe('300 eaten'))
    expect(portion(1)).toHaveAttribute('aria-pressed', 'true')
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(150))
  })

  it('opens the portions of one of several foods, with the form behind Edit', async () => {
    const more: QuickLogResult = { kind: 'food', id: 'f2', name: 'Latte', calories: 120, protein: 8, carbs: 10, fat: 5 }
    mocks.quickLog.mockImplementation(async () => {
      const logged_at = new Date().toISOString()
      db.foods = [items[0]!, more].map((item) => {
        const { id, name, calories, protein, carbs, fat } = item as typeof more
        return { id, food_name: name, calories, protein, carbs, fat, logged_at }
      })
      return { success: true, items: [items[0], more], stamp: { date: getTodayDate(), loggedAt: logged_at } }
    })
    const user = await log('eggs on toast and a latte')
    expect(within(panel()!).getByText(en.dashboard.photoResult.partHint(2))).toBeInTheDocument()
    expect(within(panel()!).queryByRole('group')).not.toBeInTheDocument()

    const latte = within(panel()!).getByRole('button', { name: /^Change how much you had.*Latte/ })
    expect(latte).toHaveAttribute('aria-expanded', 'false')
    await user.click(latte)
    expect(latte).toHaveAttribute('aria-expanded', 'true')
    expect(within(panel()!).getByRole('group', { name: en.amounts.portionOf('Latte') })).toBeInTheDocument()
    await user.click(portion(2))
    await waitFor(() => expect(db.foods.map((food) => food.calories)).toEqual([290, 240]))
    expect(eaten()).toBe('530 eaten')

    await user.click(within(panel()!).getByRole('button', { name: 'Edit Latte' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('240')
  })
})

describe('the line under the log bar', () => {
  it('says the camera reads labels, and makes room for what is said about typed text', async () => {
    const user = await log()
    const camera = screen.getByRole('button', { name: en.logForm.photo.note.camera })
    expect(screen.getByText(en.amounts.cameraHint)).toBeInTheDocument()
    expect(camera).toHaveAccessibleDescription(en.amounts.cameraHint)
    await user.type(screen.getByLabelText(en.logForm.quick.homeTitle), 'soup')
    expect(screen.queryByText(en.amounts.cameraHint)).not.toBeInTheDocument()
    expect(screen.getByText(en.logForm.photo.note.hint)).toBeInTheDocument()
  })
})

it('says how many results are below the edge of the list, until they are in sight', async () => {
  // jsdom has no layout: the list ends at 100, and the workout's row below it.
  let scrolled = false
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const bottom = this.textContent?.includes('Easy run') && this.closest('[data-result]') && !scrolled ? 160 : 100
    return { bottom } as DOMRect
  })
  const scrollIntoView = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function () {
    scrolled = true
    this.parentElement!.dispatchEvent(new Event('scroll'))
  }
  try {
    const user = await log()
    await user.click(screen.getByRole('button', { name: en.dashboard.result.moreAria(1) }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: en.dashboard.result.moreAria(1) })).not.toBeInTheDocument()
    )
  } finally {
    rect.mockRestore()
    Element.prototype.scrollIntoView = scrollIntoView
  }
})
