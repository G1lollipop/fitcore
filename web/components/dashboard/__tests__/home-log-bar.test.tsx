import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse } from '@/app/actions/quickLog'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

/** What Quick Log says about an entry, and the way to add it by hand, on the real Today. */
const { db, mocks } = vi.hoisted(() => ({
  db: { foods: [] as DietLogItem[], frequent: [] as string[] },
  mocks: { quickLog: vi.fn(), saveDietLog: vi.fn() },
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionByDate: async () => null }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: mocks.saveDietLog }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/lib/queries/frequent-foods', () => ({
  useFrequentFoods: () => ({
    loading: false,
    foods: db.frequent.map((food_name) => ({ food_name, calories: 100, protein: 1, carbs: 1, fat: 1 })),
  }),
}))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
  return { AppShell: ({ children }: { children: ReactNode }) => <MealPhotoProvider>{children}</MealPhotoProvider> }
})
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({ NutritionTargetsDialog: () => null }))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/history/history-center', () => ({ HistoryCenter: () => null }))

const text = en.logForm.quick
const refused: QuickLogResponse = { success: false, error: 'AI_UNAVAILABLE' }
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const answer = (n: number): QuickLogResponse => ({
  success: true,
  items: Array.from({ length: n }, (_, i) => ({
    kind: 'food', id: `f${i}`, name: `Food ${i}`, calories: 100, protein: 1, carbs: 1, fat: 1,
  })),
  stamp: { date: getTodayDate(), loggedAt: new Date().toISOString() },
})

function open({ readToday = true } = {}) {
  const data: DashboardData = {
    date: getTodayDate(),
    goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
    failed: readToday ? [] : ['today'],
    today: readToday
      ? {
          total_calories: 0, total_protein: 0, total_carbs: 0, total_fat: 0,
          calories_burned: 0, workout_duration: 0, diet_logs: db.foods, workout_logs: [],
        }
      : null,
  }
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={data} />
    </QueryClientProvider>
  )
  const input = () => screen.getByLabelText<HTMLInputElement>(text.homeTitle)
  const send = (words: string) => user.type(input(), `${words}{Enter}`)
  /** Fills in the form that is open and saves it. */
  const saveByHand = async (name: string | null) => {
    const form = within(await screen.findByRole('dialog'))
    if (name) await user.type(form.getByLabelText(en.logForm.edit.foodName), name)
    const calories = form.getByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '480')
    await user.click(form.getByRole('button', { name: en.logForm.create.save }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
  return { user, input, send, saveByHand }
}

const retry = () => screen.queryByRole('button', { name: text.retry })
/** Beside Retry. The pencil in the bar has the same name, and comes first. */
const byHand = () =>
  within(screen.getByRole('alert').parentElement!).queryByRole('button', { name: text.manual })
const pencil = () => screen.getAllByRole('button', { name: text.manual })[0]!

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.foods = []
  db.frequent = []
  mocks.quickLog.mockReset()
  mocks.saveDietLog.mockImplementation(async (item: DietLogItem) => ({ success: true, data: item }))
})

describe('the answer to an entry', () => {
  it.each([
    ['a failure', refused, 'alert'],
    ['nothing to log', { success: true, nothingToLog: true, items: [] } as QuickLogResponse, 'status'],
  ])('comes right under the bar, before the frequent foods: %s', async (_, response, role) => {
    db.frequent = ['Greek yogurt', 'Oats']
    mocks.quickLog.mockResolvedValue(response)
    const { input, send } = open()
    await send('2 chicken tacos')
    const message = await waitFor(() => {
      const found = screen.getAllByRole(role).find((el) => /AI is busy|Nothing to log/.test(el.textContent!))
      expect(found).toBeDefined()
      return found!
    })
    expect(input().form!.nextElementSibling).toContainElement(message)
  })

  /** In the bar, for phones. The line for screen readers and wide screens comes on top. */
  const sending = () =>
    [...document.querySelectorAll('form [aria-hidden]')].find((el) => el.textContent === text.homeSubmitting)

  it('is awaited in sight on phones too, when no list shows the entry', async () => {
    mocks.quickLog.mockReturnValue(new Promise(() => {}))
    const { send } = open({ readToday: false })
    await send('2 eggs')
    expect(sending()).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(text.homeSubmitting)
  })

  it.each([1, 3])('is awaited in sight on phones too, beside a result of %i', async (count) => {
    mocks.quickLog.mockResolvedValueOnce(answer(count)).mockReturnValue(new Promise(() => {}))
    const { send } = open()
    await send('first')
    await screen.findByRole('region', { name: en.dashboard.result.title })
    await send('second')
    expect(sending()).toBeVisible()
  })

  it('leaves the date line where it is on small phones, so that Start below it does not move', async () => {
    mocks.quickLog.mockResolvedValue(answer(1))
    const { send } = open()
    await send('2 eggs')
    await screen.findByRole('region', { name: en.dashboard.result.title })
    expect(screen.getByRole('heading', { level: 1 }).parentElement).not.toHaveClass('short-phone:hidden')
  })

  it('is said once on phones when the list shows the entry', async () => {
    mocks.quickLog.mockReturnValue(new Promise(() => {}))
    const { send } = open()
    await send('2 eggs')
    expect(await screen.findByText('2 eggs')).toBeVisible()
    expect(sending()).toBeUndefined()
  })
})

describe('adding by hand after a failure', () => {
  it('takes the words along, and the failed entry is then dealt with', async () => {
    mocks.quickLog.mockResolvedValue(refused)
    const { user, input, send, saveByHand } = open()
    await send('2 chicken tacos')
    await screen.findByRole('alert')
    await user.click(byHand()!)
    await saveByHand(null)
    expect(mocks.saveDietLog.mock.calls[0]![0]).toMatchObject({ food_name: '2 chicken tacos', calories: 480 })
    expect(input()).toHaveValue('')
    expect(retry()).not.toBeInTheDocument()
  })

  it.each([
    ['the answer was lost', lost],
    ['the database gave no clear answer', async () => ({ success: false, error: 'DB_INSERT_FAILED' })],
  ])('is not suggested when the entry may be stored already: %s', async (_, response) => {
    mocks.quickLog.mockImplementation(response)
    const { send } = open()
    await send('2 chicken tacos')
    await screen.findByRole('alert')
    expect(retry()).toBeInTheDocument()
    expect(byHand()).not.toBeInTheDocument()
  })

  it('keeps the failed entry and its Retry when another food is added with the pencil', async () => {
    mocks.quickLog.mockResolvedValue(refused)
    const { user, input, send, saveByHand } = open()
    await send('2 chicken tacos')
    await screen.findByRole('alert')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await user.click(pencil())
      await saveByHand('Banana')
      expect(screen.getByText(en.logForm.create.foodAdded)).toBeInTheDocument()
      expect(input()).toHaveValue('2 chicken tacos')
      await act(async () => vi.advanceTimersByTime(5_100))
      expect(retry()).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Enter while an input method is writing (Chinese, Japanese, Korean)', () => {
  it.each([
    ['says it is composing', { isComposing: true }],
    // Safari ends the composition before it reports the key.
    ['only sends key code 229', { keyCode: 229 }],
  ])('chooses the word and sends nothing when the browser %s', async (_, key) => {
    mocks.quickLog.mockResolvedValue(answer(1))
    const { input } = open()
    fireEvent.change(input(), { target: { value: '两个鸡蛋' } })
    // Not prevented either: the input method needs the key.
    expect(fireEvent.keyDown(input(), { key: 'Enter', ...key })).toBe(true)
    expect(mocks.quickLog).not.toHaveBeenCalled()
    expect(input()).toHaveValue('两个鸡蛋')
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 13 })
    await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(1))
    expect(mocks.quickLog.mock.calls[0]![0]).toBe('两个鸡蛋')
  })
})
