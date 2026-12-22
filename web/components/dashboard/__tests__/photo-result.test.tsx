import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { DashboardClient } from '../dashboard-client'

// The server's rows. Every action below reads or writes these.
const { db, mocks } = vi.hoisted(() => ({
  db: { foods: [] as DietLogItem[] },
  mocks: {
    parseFoodFromPhoto: vi.fn(),
    saveDietLog: vi.fn(),
    updateDietLog: vi.fn(),
    deleteDietLog: vi.fn(),
    getDashboardData: vi.fn(),
    toast: vi.fn(),
  },
}))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto: mocks.parseFoodFromPhoto }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: mocks.saveDietLog }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: mocks.updateDietLog }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: mocks.deleteDietLog }))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: mocks.getDashboardData }))
vi.mock('@/app/actions/history', () => ({ getNutritionByDate: async () => null }))
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
  return {
    AppShell: ({ children, overlay }: { children: ReactNode; overlay: ReactNode }) => (
      <MealPhotoProvider>
        {children}
        {overlay}
      </MealPhotoProvider>
    ),
  }
})
vi.mock('@/components/ai-chat/ai-chat-widget', () => ({ AIChatWidget: () => null }))
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({ NutritionTargetsDialog: () => null }))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))
vi.mock('@/components/history/history-center', () => ({ HistoryCenter: () => null }))

const text = en.dashboard.photoResult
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

const findPanel = () => screen.findByRole('region', { name: en.dashboard.result.title })
const panel = () => screen.queryByRole('region', { name: en.dashboard.result.title })
const inPanel = () => within(panel()!)
const eaten = () => screen.getByTestId('calories-eaten').textContent
const row = (name: string) => inPanel().getByRole('button', { name: new RegExp(`^${name}`) })
const portion = (n: number) => inPanel().getByRole('button', { name: text.portionAria(n) })
const marks = () => [...document.querySelectorAll('mark')].map((mark) => mark.textContent)

async function logPhoto(data: Partial<ParsedMealPhoto> = {}, caption = '') {
  mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: { ...parsed, ...data } })
  const user = userEvent.setup({ delay: null })
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}>
      <DashboardClient userId="user-1" userName="Sam" initialDashboardData={dashboard()} />
    </QueryClientProvider>
  )
  const input = await waitFor(() => {
    const found = container.querySelector<HTMLInputElement>('input[type="file"]')
    expect(found).not.toBeNull()
    return found!
  })
  await user.upload(input, new File(['x'], 'meal.jpg', { type: 'image/jpeg' }))
  if (caption) await user.type(screen.getByLabelText(en.logForm.photo.send.caption), caption)
  await user.click(screen.getByRole('button', { name: en.logForm.photo.send.submit }))
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  db.foods = []
  mocks.toast.mockReturnValue({ dismiss: vi.fn() })
  mocks.getDashboardData.mockImplementation(async () => dashboard())
  mocks.saveDietLog.mockImplementation(async (item: DietLogItem) => {
    db.foods = [...db.foods, item]
    return { success: true, data: item }
  })
  mocks.updateDietLog.mockReset().mockImplementation(async (id: string, next: DietLogItem) => {
    if (!db.foods.some((food) => food.id === id)) return { success: false, error: 'ORIGINAL_RECORD_GONE' }
    db.foods = db.foods.map((food) => (food.id === id ? { ...food, ...next } : food))
    return { success: true }
  })
  mocks.deleteDietLog.mockImplementation(async (id: string) => {
    db.foods = db.foods.filter((food) => food.id !== id)
    return { success: true }
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100 }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpeg'])))
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a meal photo on Today', () => {
  it('opens the result panel as one unchecked entry, without another read', async () => {
    const user = await logPhoto({}, 'no skin')
    await findPanel()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(en.dashboard.result.title)
    expect(inPanel().getByText('“no skin”')).toBeInTheDocument()
    expect(marks()).toEqual([expect.stringContaining('520')])
    expect(row('Chicken')).toHaveTextContent('285')
    expect(row('Rice')).toHaveTextContent('235')
    expect(eaten()).toBe('520 eaten')
    expect(db.foods).toHaveLength(1)
    expect(mocks.getDashboardData).not.toHaveBeenCalled()
    // Only "Recognizing": the panel is the confirmation.
    expect(mocks.toast).toHaveBeenCalledTimes(1)

    // Checked: back to the normal page, with nothing marked.
    await user.click(screen.getByRole('button', { name: en.dashboard.result.done }))
    expect(panel()).not.toBeInTheDocument()
    expect(marks()).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo')
  })

  it('rescales a part at once, saves it, and leaves the entry unchecked', async () => {
    let answer!: () => void
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
      await new Promise<void>((resolve) => (answer = resolve))
      db.foods = [{ ...next, id }]
      return { success: true }
    })
    await user.click(row('Rice'))
    expect(portion(1)).toHaveAttribute('aria-pressed', 'true')
    await user.click(portion(0.5))
    // Before the server has answered.
    expect(eaten()).toBe('403 eaten')
    expect(row('Rice')).toHaveTextContent('118')
    await act(async () => answer())
    expect(db.foods).toMatchObject([
      { id: 'photo-1', food_name: 'Chicken and rice', calories: 403, protein: 46, carbs: 27, fat: 12 },
    ])
    expect(marks()).toEqual([expect.stringContaining('403')])
    expect(mocks.getDashboardData).not.toHaveBeenCalled()
  })

  it('ends quick taps in one last save', async () => {
    const answers: (() => void)[] = []
    await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockImplementation(async (id: string, next: DietLogItem) => {
      await new Promise<void>((resolve) => answers.push(resolve))
      db.foods = [{ ...next, id }]
      return { success: true }
    })
    fireEvent.click(row('Rice'))
    fireEvent.click(portion(0.5))
    fireEvent.click(portion(1.5))
    fireEvent.click(portion(2))
    await waitFor(() => expect(eaten()).toBe('755 eaten'))
    await act(async () => answers[0]!())
    await act(async () => answers[1]!())
    expect(mocks.updateDietLog).toHaveBeenCalledTimes(2)
    expect(db.foods[0]!.calories).toBe(755)
    expect(eaten()).toBe('755 eaten')
  })

  it('removes a part from the total and the name, puts it back, and keeps the last one', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(row('Rice'))
    await user.click(inPanel().getByRole('button', { name: text.removeAria('Rice') }))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Chicken', calories: 285, carbs: 1 }))
    expect(eaten()).toBe('285 eaten')
    const putBack = inPanel().getByRole('button', { name: text.putBackAria('Rice') })
    expect(putBack).toHaveFocus()

    // Undo is there to take the whole meal away.
    await user.click(inPanel().getAllByRole('button', { name: /^Chicken/ }).at(-1)!)
    expect(inPanel().queryByRole('button', { name: text.removeAria('Chicken') })).not.toBeInTheDocument()

    await user.click(putBack)
    await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Chicken and rice', calories: 520 }))
  })

  it('restores the saved values when a correction fails, and says so', async () => {
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockResolvedValue({ success: false, error: 'DB_UPDATE_FAILED' })
    await user.click(row('Rice'))
    await user.click(portion(2))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.saveFailed }))
    )
    expect(eaten()).toBe('520 eaten')
    expect(row('Rice')).toHaveTextContent('235')
    expect(portion(1)).toHaveAttribute('aria-pressed', 'true')
  })

  it('undo waits for a correction still being saved, then removes the meal', async () => {
    let answer!: () => void
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return { success: true }
    })
    await user.click(row('Rice'))
    await user.click(portion(2))
    await user.click(screen.getByRole('button', { name: en.dashboard.result.undo }))
    expect(mocks.deleteDietLog).not.toHaveBeenCalled()
    await act(async () => answer())
    await waitFor(() => expect(panel()).not.toBeInTheDocument())
    expect(db.foods).toEqual([])
    expect(eaten()).toBe('0 eaten')
  })

  it('offers portions of the whole meal when there is one part, and names a label as the source', async () => {
    const user = await logPhoto({
      fromLabel: true,
      notes: 'One bar',
      parts: [{ name: 'Bar', calories: 520, protein: 48, carbs: 52, fat: 12 }],
    })
    await findPanel()
    expect(inPanel().getByText(`${text.fromLabel}. One bar`)).toBeInTheDocument()
    expect(inPanel().getByText(text.wholeHint)).toBeInTheDocument()
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(260))
  })

  it('drops the parts once the entry was edited by hand', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(inPanel().getByRole('button', { name: /Edit Chicken and rice/ }))
    const calories = await screen.findByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '600')
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(inPanel().getByText('600')).toBeInTheDocument())
    expect(marks()).toEqual([])
    expect(inPanel().queryByText(text.partHint)).not.toBeInTheDocument()
  })

  it('asks first when unsure, and what the user confirmed is not marked', async () => {
    const user = await logPhoto({ confidence: 0.5 })
    await user.click(await screen.findByRole('button', { name: en.logForm.photo.saveToToday }))
    await waitFor(() => expect(eaten()).toBe('520 eaten'))
    expect(panel()).not.toBeInTheDocument()
    expect(marks()).toEqual([])
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: en.logForm.photo.logged })
    )
  })
})
