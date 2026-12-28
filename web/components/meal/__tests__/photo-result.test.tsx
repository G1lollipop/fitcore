import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'
import { mayLeaveMeals } from '@/lib/utils/unsaved-meals'
import { DashboardClient } from '@/components/dashboard/dashboard-client'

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
vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto: mocks.parseFoodFromPhoto }))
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
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/meal/meal-photo-context')
  const { CoachProvider, useCoach } = await import('@/components/ai-chat/coach-context')
  const CoachButton = () => {
    const { open } = useCoach()
    return <button onClick={() => open()}>open coach</button>
  }
  return {
    AppShell: ({
      children,
      overlay,
      onNavChange,
    }: {
      children: ReactNode
      overlay: ReactNode
      onNavChange: (id: string) => void
    }) => (
      <CoachProvider>
        <MealPhotoProvider>
          <button onClick={() => onNavChange('nutrition')}>go to record</button>
          <CoachButton />
          {children}
          {overlay}
        </MealPhotoProvider>
      </CoachProvider>
    ),
  }
})
vi.mock('@/components/ai-chat/ai-chat-widget', () => ({ AIChatWidget: () => null }))
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({ NutritionTargetsDialog: () => null }))
vi.mock('@/components/dashboard/home-plan-section', () => ({ HomePlanSection: () => null }))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))

const text = en.dashboard.photoResult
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
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') => db.foods.reduce((total, row) => total + row[key], 0)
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

// The meal page is the dialog with the main button at its end.
const mainButton = () =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((button) =>
    // The last one is there while words for the AI were not sent.
    /^((Done|Save) |Send to the AI)/.test(button.textContent!)
  )
const panel = () => mainButton()?.closest<HTMLElement>('[role="dialog"]') ?? null
const findPanel = () =>
  waitFor(() => {
    expect(panel()).not.toBeNull()
    return panel()!
  })
const inPanel = () => within(panel()!)
const total = () => inPanel().getByTestId('meal-total').textContent
const eaten = () => screen.getAllByTestId('calories-eaten')[0]!.textContent
const row = (name: string) => inPanel().getByRole('button', { name: new RegExp(`^${name}`) })
const amount = (n: number, of: string) =>
  within(inPanel().getByRole('group', { name: en.amounts.howMuchOf(of) })).getByRole('button', {
    name: en.amounts.portions[n],
  })
/** Of the rice, whose row is open. */
const portion = (n: number) => amount(n, 'Rice')
const editNumbers = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(inPanel().getByRole('button', { name: pageText.byHand }))
const done = (user: ReturnType<typeof userEvent.setup>) => user.click(mainButton()!)
/** In today's list, behind the page. */
const marks = () => [...document.querySelectorAll('button mark:not([hidden] *)')].map((mark) => mark.textContent)

/** Its page, from today's list. */
const openFromList = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /^Edit Chicken and rice/ }))
  await findPanel()
}

const bar = () => screen.getByLabelText<HTMLInputElement>(en.logForm.quick.homeTitle)
const camera = (withNote = false) =>
  screen.getByRole('button', {
    name: withNote ? en.logForm.photo.note.cameraWithNote : en.logForm.photo.note.camera,
  })

async function open(note = '') {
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
  if (note) await user.type(bar(), note)
  const pick = async () => {
    await user.click(camera(!!bar().value))
    await user.upload(input, new File(['x'], 'meal.jpg', { type: 'image/jpeg' }))
  }
  return { user, input, pick }
}

async function logPhoto(data: Partial<ParsedMealPhoto> = {}, note = '') {
  mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: { ...parsed, ...data } })
  const { user, pick } = await open(note)
  await pick()
  return user
}

/** The server's answer to the next call, when the test says so. */
function hold(mock: ReturnType<typeof vi.fn>) {
  const real = mock.getMockImplementation() as (...args: unknown[]) => unknown
  let release!: () => void
  mock.mockImplementationOnce(async (...args: unknown[]) => {
    await new Promise<void>((resolve) => (release = resolve))
    return real(...args)
  })
  return () => act(async () => release())
}
/** In an open food editor. */
async function editTo(user: ReturnType<typeof userEvent.setup>, field: string, value: string) {
  const input = await screen.findByLabelText(field)
  await user.clear(input)
  await user.type(input, value)
  await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
}

beforeEach(() => {
  // Midday in Chicago, so that no test runs past midnight into a new day.
  vi.setSystemTime('2026-07-08T18:00:00Z')
  vi.clearAllMocks()
  db.foods = []
  mocks.toast.mockReturnValue({ dismiss: vi.fn() })
  mocks.getDashboardData.mockImplementation(async () => dashboard())
  // The columns are integers: the database refuses a fraction.
  const refused = (item: DietLogItem) => ![item.calories, item.protein, item.carbs, item.fat].every(Number.isInteger)
  mocks.saveDietLog.mockImplementation(async (item: DietLogItem) => {
    if (refused(item)) return { success: false, error: 'DB_INSERT_FAILED' }
    db.foods = [...db.foods, item]
    return { success: true, data: item }
  })
  mocks.updateDietLog.mockReset().mockImplementation(async (id: string, next: DietLogItem) => {
    if (refused(next)) return { success: false, error: 'DB_UPDATE_FAILED' }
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
  it('is stored at once and opens its page, with every food included', async () => {
    const user = await logPhoto({}, 'no skin')
    await findPanel()
    expect(db.foods).toHaveLength(1)
    expect(inPanel().getByRole('heading', { level: 2, name: 'Chicken and rice' })).toBeInTheDocument()
    expect(inPanel().getByText(pageText.note('no skin'))).toBeInTheDocument()
    expect(total()).toBe(`520 kcal ${pageText.estimate}`)
    expect(row('Chicken')).toHaveTextContent('285')
    expect(row('Rice')).toHaveTextContent('235')
    expect(amount(1, 'Chicken and rice')).toHaveAttribute('aria-pressed', 'true')
    expect(eaten()).toBe('520 eaten')
    expect(mocks.getDashboardData).not.toHaveBeenCalled()
    // The page is the confirmation.
    expect(mocks.toast).not.toHaveBeenCalled()

    // Checked: back to Today, with nothing marked.
    await done(user)
    expect(panel()).toBeNull()
    expect(marks()).toEqual([])
    expect(db.foods).toHaveLength(1)
  })

  it('takes half of the whole meal with one tap, on top of what was changed in it', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(amount(0.5, 'Chicken and rice'))
    // Half of 520, and the rows (143 and 117) add up to it.
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 260, protein: 24, carbs: 26, fat: 6 }))
    expect(row('Chicken')).toHaveTextContent('143')
    expect(row('Rice')).toHaveTextContent('117')
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(201))
    await user.click(amount(1, 'Chicken and rice'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(285 + 118))
    await user.click(portion(1))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 520, protein: 48, carbs: 52, fat: 12 }))
  })

  it('closes without being checked, and a tap on the entry opens it again as it was', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await user.click(inPanel().getByRole('button', { name: pageText.close }))
    expect(panel()).toBeNull()
    expect(marks()).toEqual([expect.stringContaining('403')])
    expect(db.foods).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /^Edit Chicken and rice/ }))
    await findPanel()
    expect(row('Rice')).toHaveTextContent(en.amounts.portions[0.5]!)
    await user.keyboard('{Escape}')
    expect(panel()).toBeNull()
  })

  it('shows the photo as a row of the day while it is read, and no message', async () => {
    mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: parsed })
    const { pick } = await open()
    const read = hold(mocks.parseFoodFromPhoto)
    await pick()
    expect(await screen.findByText(en.logForm.photo.reading)).toBeInTheDocument()
    expect(mocks.toast).not.toHaveBeenCalled()
    await read()
    await findPanel()
    expect(screen.queryByText(en.logForm.photo.reading)).not.toBeInTheDocument()
  })

  it('does not take the place of a meal that is open', async () => {
    const answers: (() => void)[] = []
    const { user, input, pick } = await open()
    mocks.parseFoodFromPhoto
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => answers.push(resolve))
        return { success: true, data: parsed }
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          ...parsed,
          id: 'photo-2',
          food_name: 'Soup',
          parts: [{ ...parsed.parts[0]!, name: 'Soup' }],
          calories: 285,
          protein: 43,
          carbs: 1,
          fat: 11,
        },
      })
    await pick()
    await waitFor(() => expect(answers).toHaveLength(1))
    await user.click(camera())
    await user.upload(input, new File(['y'], 'second.jpg', { type: 'image/jpeg' }))
    await waitFor(() => expect(db.foods).toHaveLength(1))
    await findPanel()
    expect(inPanel().getByRole('heading', { level: 2 })).toHaveTextContent('Soup')
    await act(async () => answers[0]!())
    await waitFor(() => expect(db.foods).toHaveLength(2))
    expect(inPanel().getByRole('heading', { level: 2 })).toHaveTextContent('Soup')
    await done(user)
    await findPanel()
    expect(inPanel().getByRole('heading', { level: 2 })).toHaveTextContent('Chicken and rice')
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

  it('comes back with the corrected portion, still unchecked, after a delete and its Undo', async () => {
    mocks.restoreDietLog.mockImplementation(async (item: DietLogItem) => {
      db.foods = [...db.foods, item]
      return { success: true, data: item }
    })
    const user = await logPhoto()
    await findPanel()
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await editNumbers(user)
    await user.click(await screen.findByRole('button', { name: en.deleteEntry.deleteFood }))
    await waitFor(() => expect(db.foods).toEqual([]))
    expect(eaten()).toBe('0 eaten')

    const { action } = mocks.toast.mock.calls.at(-1)![0]
    await act(async () => action.props.onClick())
    await waitFor(() => expect(db.foods).toMatchObject([{ id: 'photo-1', calories: 403 }]))
    expect(eaten()).toBe('403 eaten')
    expect(marks()).toEqual([expect.stringContaining('403')])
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
    fireEvent.click(portion(0.75))
    fireEvent.click(portion(2))
    await waitFor(() => expect(eaten()).toBe('755 eaten'))
    await act(async () => answers[0]!())
    await act(async () => answers[1]!())
    expect(mocks.updateDietLog).toHaveBeenCalledTimes(2)
    expect(db.foods[0]!.calories).toBe(755)
    expect(eaten()).toBe('755 eaten')
  })

  it('leaves a food out of the total and of a name that says it, puts it back, and keeps the last one', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(inPanel().getByRole('button', { name: text.removeAria('Rice') }))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Chicken', calories: 285, carbs: 1 }))
    expect(eaten()).toBe('285 eaten')
    const putBack = inPanel().getByRole('button', { name: text.putBackAria('Rice') })
    expect(putBack).toHaveFocus()

    // Undo is there to take the whole meal away.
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
    // On the page itself: a message would cover it.
    expect(await inPanel().findByRole('alert')).toHaveTextContent(text.saveFailed)
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(eaten()).toBe('520 eaten')
    expect(row('Rice')).toHaveTextContent('235')
    expect(portion(1)).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps its parts when a correction was stored although its answer was lost', async () => {
    const user = await logPhoto()
    await findPanel()
    for (let i = 0; i < 2; i++) {
      mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
        db.foods = [{ ...next, id }]
        throw new TypeError('Failed to fetch')
      })
    }
    await user.click(row('Rice'))
    await user.click(portion(2))
    await waitFor(() => expect(mocks.getDashboardData).toHaveBeenCalled())
    await waitFor(() => expect(eaten()).toBe('755 eaten'))
    expect(row('Rice')).toHaveTextContent('470')
    expect(portion(2)).toHaveAttribute('aria-pressed', 'true')
    await user.click(portion(1))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(520))
  })

  it.each([
    ['last', false],
    ['first', true],
  ])('tells two equal parts apart when the %s of two failed removals was stored', async (_, storedFirst) => {
    const same = { calories: 100, protein: 2, carbs: 15, fat: 4 }
    const user = await logPhoto({
      food_name: 'Bar and cookie',
      calories: 200,
      protein: 4,
      carbs: 30,
      fat: 8,
      parts: [
        { name: 'Bar', ...same },
        { name: 'Cookie', ...same },
      ],
    })
    await findPanel()
    const removeLosing = async (name: string, stored: boolean) => {
      for (let i = 0; i < 2; i++) {
        mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
          if (stored) db.foods = [{ ...next, id }]
          throw new TypeError('Failed to fetch')
        })
      }
      await user.click(inPanel().getByRole('button', { name: text.removeAria(name) }))
    }
    // The day cannot be read between the two.
    mocks.getDashboardData.mockResolvedValue(null)
    const [lost, notStored] = storedFirst ? ['Bar', 'Cookie'] : ['Cookie', 'Bar']
    await removeLosing(storedFirst ? lost! : notStored!, storedFirst)
    await waitFor(() => expect(eaten()).toBe('200 eaten'))
    mocks.getDashboardData.mockImplementation(async () => dashboard())
    await removeLosing(storedFirst ? notStored! : lost!, !storedFirst)

    await user.click(await inPanel().findByRole('button', { name: text.putBackAria(lost!) }))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Bar and cookie', calories: 200 }))
    expect(eaten()).toBe('200 eaten')
  })

  it('opens an unchecked meal with its foods from "Today\'s meals" too', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /Today's meals/ }))
    const sheet = await screen.findByRole('dialog')
    await user.click(await within(sheet).findByRole('button', { name: /Edit Chicken/ }))
    await findPanel()
    expect(total()).toBe(`520 kcal ${pageText.estimate}`)
    // Its photo is only on the page that opened after it was read.
    expect(inPanel().queryByRole('img')).not.toBeInTheDocument()
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ calories: 403 }))
    expect(eaten()).toBe('403 eaten')
    await done(user)
    await waitFor(() => expect(marks()).toEqual([]))
    await user.keyboard('{Escape}')

    // The other page of the same meal has the change, food by food.
    await openFromList(user)
    expect(row('Rice')).toHaveTextContent('118')
    expect(row('Chicken')).toHaveTextContent('285')
  })

  it('sees that a food without calories was left out on another page of the meal', async () => {
    const coffee = { name: 'Black coffee', calories: 0, protein: 0, carbs: 0, fat: 0 }
    const user = await logPhoto({ parts: [...parsed.parts, coffee] })
    await findPanel()
    await done(user)
    await user.click(screen.getByRole('button', { name: /Today's meals/ }))
    const sheet = await screen.findByRole('dialog')
    await user.click(await within(sheet).findByRole('button', { name: /Edit Chicken/ }))
    await findPanel()
    await user.click(inPanel().getByRole('button', { name: text.removeAria('Black coffee') }))
    await waitFor(() => expect(db.foods[0]!.meal!.foods.map((food) => food.portion)).toEqual([1, 1, 0]))
    await done(user)
    await user.keyboard('{Escape}')

    await openFromList(user)
    expect(inPanel().getByRole('button', { name: text.putBackAria('Black coffee') })).toBeInTheDocument()
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.meal!.foods.map((food) => food.portion)).toEqual([1, 0.5, 0]))
  })

  it('is stored with its foods, and each change with it', async () => {
    const user = await logPhoto()
    await findPanel()
    const [chicken, rice] = parsed.parts
    const meal = {
      name: 'Chicken and rice',
      portion: 1,
      foods: [
        { ...chicken, portion: 1 },
        { ...rice, portion: 1 },
      ],
    }
    expect(db.foods[0]!.meal).toEqual(meal)
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await user.click(amount(0.5, 'Chicken and rice'))
    await waitFor(() =>
      expect(db.foods[0]!.meal).toEqual({ ...meal, portion: 0.5, foods: [meal.foods[0], { ...rice, portion: 0.5 }] })
    )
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
    expect(inPanel().getByText(en.amounts.howMuch)).toBeInTheDocument()
    expect(inPanel().queryByText(pageText.inMeal)).not.toBeInTheDocument()
    await user.click(amount(0.5, 'Chicken and rice'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(260))
  })

  it('starts anew from an amount the editor gave, also one the meal had before', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(amount(0.5, 'Chicken and rice'))
    await user.click(amount(1, 'Chicken and rice'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(520))
    await user.click(inPanel().getByRole('button', { name: pageText.changeTimeAria }))
    const dialog = within(await screen.findByRole('dialog', { name: en.logForm.edit.dietTitle }))
    await user.click(dialog.getByRole('button', { name: en.amounts.portions[0.5] }))
    await user.click(dialog.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(eaten()).toBe('260 eaten'))
    expect(amount(1, 'Chicken and rice')).toHaveAttribute('aria-pressed', 'true')
    await user.click(amount(0.5, 'Chicken and rice'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(130))
  })

  it('keeps the shares of its foods through a zero typed by mistake', async () => {
    const user = await logPhoto()
    await findPanel()
    for (const typed of ['0', '1', '600']) {
      await editNumbers(user)
      await editTo(user, en.logForm.edit.calories, typed)
      await waitFor(() => expect(db.foods[0]!.calories).toBe(Number(typed)))
    }
    expect(row('Chicken')).toHaveTextContent('329 kcal')
    expect(row('Rice')).toHaveTextContent('271 kcal')
  })

  it.each([
    ['stored', 0.9],
    ['not stored yet', 0.5],
  ])('can go back to all of it after the calories were typed in at Most or Double: %s', async (_, confidence) => {
    const user = await logPhoto({ confidence })
    await findPanel()
    for (const [portion, typed] of [
      [0.75, '901'],
      [2, '1333'],
    ] as const) {
      await user.click(amount(portion, 'Chicken and rice'))
      await editNumbers(user)
      const calories = await screen.findByLabelText(en.logForm.edit.calories)
      await user.clear(calories)
      await user.type(calories, typed)
      const store = confidence < 0.75 ? en.amounts.useNumbers : en.logForm.edit.save
      await user.click(screen.getByRole('button', { name: store }))
      await waitFor(() => expect(total()).toMatch(`${Number(typed).toLocaleString('en-US')} kcal`))
      await user.click(amount(1, 'Chicken and rice'))
      await waitFor(() => expect(total()).not.toMatch(Number(typed).toLocaleString('en-US')))
    }
    if (confidence < 0.75) await done(user)
    await waitFor(() => expect(db.foods).toMatchObject([{ calories: 667 }]))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps its foods when the calories are typed in, each with its share, and Undo too', async () => {
    const user = await logPhoto()
    await findPanel()
    await editNumbers(user)
    await editTo(user, en.logForm.edit.calories, '600')
    await waitFor(() => expect(total()).toBe('600 kcal'))
    expect(marks()).toEqual([])
    expect(row('Chicken')).toHaveTextContent('329 kcal')
    expect(row('Rice')).toHaveTextContent('271 kcal')
    // They still correct the total.
    await user.click(inPanel().getByRole('button', { name: text.removeAria('Rice') }))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(329))
    await user.click(inPanel().getByRole('button', { name: en.dashboard.result.undo }))
    await waitFor(() => expect(db.foods).toEqual([]))
  })

  describe.each([
    ['its page', async (user: ReturnType<typeof userEvent.setup>) => editNumbers(user)],
    [
      'the "Today\'s meals" sheet',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.keyboard('{Escape}')
        await user.click(screen.getByRole('button', { name: /Today's meals/ }))
        const sheet = await screen.findByRole('dialog')
        await user.click(await within(sheet).findByRole('button', { name: /Edit Chicken/ }))
        await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
      },
    ],
    [
      'Record',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.keyboard('{Escape}')
        await user.click(screen.getByRole('button', { name: 'go to record' }))
        const rows = await screen.findAllByRole('button', { name: /Edit Chicken/ })
        await user.click(rows.at(-1)!)
        await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
      },
    ],
  ])('a hand edit in %s', (_, openEditor) => {
    it('is on screen at once, so no portion can bring the old values back', async () => {
      const user = await logPhoto()
      await findPanel()
      const answer = hold(mocks.getDashboardData)
      await openEditor(user)
      await editTo(user, en.logForm.edit.calories, '600')
      // The day has not been read again yet.
      await waitFor(() => expect(eaten()).toBe('600 eaten'))
      await answer()
      expect(db.foods[0]!.calories).toBe(600)
      expect(eaten()).toBe('600 eaten')
    })

    it('is saved after a portion still on its way, never before it', async () => {
      const user = await logPhoto()
      await findPanel()
      const first = hold(mocks.updateDietLog)
      await user.click(row('Rice'))
      await user.click(portion(0.5))
      await user.click(portion(2))
      await openEditor(user)
      await editTo(user, en.logForm.edit.calories, '600')
      await first()
      await waitFor(() => expect(mocks.updateDietLog).toHaveBeenCalledTimes(3))
      await waitFor(() => expect(eaten()).toBe('600 eaten'))
      expect(db.foods[0]!.calories).toBe(600)
    })
  })

  it('keeps a new name when an amount is changed before the day is read again', async () => {
    const user = await logPhoto()
    await findPanel()
    const answer = hold(mocks.getDashboardData)
    await editNumbers(user)
    await editTo(user, en.logForm.edit.foodName, 'Lunch')
    await waitFor(() => expect(screen.queryByLabelText(en.logForm.edit.foodName)).toBeNull())
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Lunch', calories: 403 }))
    await answer()
  })

  describe('text in the log bar', () => {
    const sentNotes = () => mocks.parseFoodFromPhoto.mock.calls.map(([fd]) => (fd as FormData).get('caption'))
    const ok = { success: true, data: parsed }

    it('goes with the photo, says so, and is cleared only once the photo is saved', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      const { user, pick } = await open('half the rice')
      expect(screen.getByRole('status')).toHaveTextContent(en.logForm.photo.note.hint)
      expect(bar()).toHaveAccessibleDescription(en.logForm.photo.note.hint)
      const saved = hold(mocks.saveDietLog)
      await pick()
      await waitFor(() => expect(mocks.saveDietLog).toHaveBeenCalled())
      expect(sentNotes()).toEqual(['half the rice'])
      expect(bar()).toHaveValue('half the rice')
      expect(screen.getByText(en.logForm.photo.note.inUse)).toBeInTheDocument()
      // Enter must not log the same words as a second entry.
      await user.type(bar(), '{Enter}')
      expect(bar()).toHaveValue('half the rice')
      await saved()
      await waitFor(() => expect(bar()).toHaveValue(''))
      await openFromList(user)
      expect(inPanel().getByText(pageText.note('half the rice'))).toBeInTheDocument()
    })

    it('stays after a failure, and Retry sends it again', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' }).mockResolvedValue(ok)
      const { user, pick } = await open('half the rice')
      await pick()
      expect(await screen.findByText(en.logForm.photo.recognizeFailed)).toBeInTheDocument()
      expect(bar()).toHaveValue('half the rice')
      expect(screen.getByText(en.logForm.photo.note.hint)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: en.logForm.photo.retry }))
      await findPanel()
      expect(sentNotes()).toEqual(['half the rice', 'half the rice'])
      expect(bar()).toHaveValue('')
    })

    it('stays when the meal is discarded', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue({ ...ok, data: { ...parsed, confidence: 0.4 } })
      const { user, pick } = await open('half the rice')
      await pick()
      await findPanel()
      await user.click(inPanel().getByRole('button', { name: pageText.close }))
      await user.click(screen.getByRole('button', { name: pageText.discard }))
      expect(bar()).toHaveValue('half the rice')
      expect(screen.getByText(en.logForm.photo.note.hint)).toBeInTheDocument()
      expect(db.foods).toEqual([])
    })

    it('is not touched when it was changed in the meantime', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      const { user, pick } = await open('half the rice')
      const saved = hold(mocks.saveDietLog)
      await pick()
      await waitFor(() => expect(mocks.saveDietLog).toHaveBeenCalled())
      await user.clear(bar())
      await user.type(bar(), 'an apple')
      await saved()
      await waitFor(() => expect(eaten()).toBe('520 eaten'))
      expect(bar()).toHaveValue('an apple')
    })

    it('is not sent again with a second photo while the first is being read', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      const { user, input, pick } = await open('half the rice')
      const first = hold(mocks.parseFoodFromPhoto)
      await pick()
      await waitFor(() => expect(sentNotes()).toEqual(['half the rice']))
      await user.click(camera())
      await user.upload(input, new File(['y'], 'second.jpg', { type: 'image/jpeg' }))
      await waitFor(() => expect(sentNotes()).toEqual(['half the rice', null]))
      await first()
      await waitFor(() => expect(bar()).toHaveValue(''))
    })

    it('is what was there at the tap: a failed entry that returns later is not sent or cleared', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      mocks.quickLog.mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
      const { user, input } = await open('2 eggs')
      const failed = hold(mocks.quickLog)
      await user.type(bar(), '{Enter}')
      await user.click(camera())
      await failed()
      await waitFor(() => expect(bar()).toHaveValue('2 eggs'))
      await user.upload(input, new File(['x'], 'meal.jpg', { type: 'image/jpeg' }))
      await waitFor(() => expect(eaten()).toBe('520 eaten'))
      expect(sentNotes()).toEqual([null])
      expect(bar()).toHaveValue('2 eggs')
    })

    it('loses only the words that were sent when more were added', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      const { user, pick } = await open('half the rice')
      const saved = hold(mocks.saveDietLog)
      await pick()
      await waitFor(() => expect(mocks.saveDietLog).toHaveBeenCalled())
      await user.type(bar(), ', an apple')
      expect(bar()).toHaveAccessibleDescription(en.logForm.photo.note.partlyInUse)
      await saved()
      await waitFor(() => expect(bar()).toHaveValue('an apple'))
      expect(bar()).toHaveAccessibleDescription(en.logForm.photo.note.hint)
    })

    it('logs only the added words on Enter, and keeps the sent ones until the photo is saved', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue(ok)
      mocks.quickLog.mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
      const { user, pick } = await open('half the rice')
      const saved = hold(mocks.saveDietLog)
      await pick()
      await waitFor(() => expect(mocks.saveDietLog).toHaveBeenCalled())
      await user.type(bar(), ', an apple{Enter}')
      await waitFor(() => expect(mocks.quickLog).toHaveBeenCalledTimes(1))
      expect(mocks.quickLog.mock.calls[0]).toContain('an apple')
      expect(bar()).toHaveValue('half the rice')
      await saved()
      await waitFor(() => expect(bar()).toHaveValue(''))
    })

    const notAbout = () => inPanel().queryByRole('button', { name: text.notAboutAria })
    const undo = () => screen.getByRole('button', { name: en.dashboard.result.undo })

    it('comes back when it was not about the meal, and Undo then leaves it alone', async () => {
      const user = await logPhoto({}, 'bench press 3x10 60kg')
      await findPanel()
      expect(bar()).toHaveValue('')
      await user.click(notAbout()!)
      expect(bar()).toHaveValue('bench press 3x10 60kg')
      expect(notAbout()).not.toBeInTheDocument()

      // Logged by now, or deleted by the user: not a second time.
      fireEvent.change(bar(), { target: { value: '' } })
      await user.click(undo())
      await waitFor(() => expect(panel()).not.toBeInTheDocument())
      expect(bar()).toHaveValue('')
    })

    it('comes back with Undo', async () => {
      const user = await logPhoto({}, 'half the rice')
      await findPanel()
      await user.click(undo())
      await waitFor(() => expect(panel()).not.toBeInTheDocument())
      expect(bar()).toHaveValue('half the rice')
    })

    it('never replaces what was typed since', async () => {
      const user = await logPhoto({}, 'half the rice')
      await findPanel()
      fireEvent.change(bar(), { target: { value: 'an apple' } })
      await user.click(notAbout()!)
      expect(bar()).toHaveValue('an apple')
      expect(mocks.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: text.barNotEmpty }))
      // Still there to try again.
      expect(notAbout()).toBeInTheDocument()
      await user.click(undo())
      await waitFor(() => expect(panel()).not.toBeInTheDocument())
      expect(bar()).toHaveValue('an apple')
    })
  })

  it.each(['open coach', 'go to record'])('confirms with a message when Today is out of sight (%s)', async (away) => {
    mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: parsed })
    const { user, pick } = await open()
    const saved = hold(mocks.saveDietLog)
    await pick()
    await waitFor(() => expect(mocks.saveDietLog).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: away }))
    await saved()
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: en.logForm.photo.logged }))
    )
  })

  describe('that comes while the user is busy', () => {
    const check = en.logForm.photo.check
    /** The message, and its button. */
    const message = () => mocks.toast.mock.lastCall![0]
    const openFromMessage = () => act(async () => message().action.props.onClick())
    const training = () => {
      const marker = document.createElement('span')
      marker.dataset.coversToday = ''
      document.body.append(marker)
      return () => marker.remove()
    }

    it('does not take words from someone who is typing the next entry', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: parsed })
      const { user, pick } = await open()
      const read = hold(mocks.parseFoodFromPhoto)
      await pick()
      await user.type(bar(), 'a glass of ')
      await read()
      await waitFor(() => expect(eaten()).toBe('520 eaten'))
      expect(panel()).toBeNull()
      await user.keyboard('orange juice')
      expect(bar()).toHaveValue('a glass of orange juice')
      expect(message()).toMatchObject({ title: en.logForm.photo.logged })
      await openFromMessage()
      await findPanel()
      expect(total()).toBe(`520 kcal ${pageText.estimate}`)
    })

    it('does not cover a workout', async () => {
      const finish = training()
      const user = await logPhoto()
      await waitFor(() => expect(eaten()).toBe('520 eaten'))
      expect(panel()).toBeNull()
      expect(message().action.props.altText).toBe(check.openAria('Chicken and rice'))
      finish()
      await openFromList(user)
      expect(row('Rice')).toBeInTheDocument()
    })

    it('waits in the list when the AI is not sure, and is not stored', async () => {
      const finish = training()
      const user = await logPhoto({ confidence: 0.5 })
      const button = await screen.findByRole('button', { name: check.openAria('Chicken and rice') })
      expect(panel()).toBeNull()
      expect(screen.getByText(en.logForm.photo.notSaved)).toBeInTheDocument()
      expect(message().title).toBe(en.logForm.photo.notSaved)
      expect(db.foods).toEqual([])
      finish()
      await user.click(button)
      await findPanel()
      expect(screen.queryByText(en.logForm.photo.notSaved)).not.toBeInTheDocument()
      await done(user)
      await waitFor(() => expect(db.foods).toHaveLength(1))
    })
  })

  it('leaves nothing to tap for half a second after it closes', async () => {
    const held = () => document.documentElement.classList.contains('pointer-events-none')
    const user = await logPhoto()
    await findPanel()
    // The page of the test before has just gone.
    await waitFor(() => expect(held()).toBe(false))
    await done(user)
    expect(held()).toBe(true)
    await waitFor(() => expect(held()).toBe(false))
  })

  it('says once that a change was not saved', async () => {
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockResolvedValueOnce({ success: false, error: 'DB_UPDATE_FAILED' })
    await user.click(amount(0.5, 'Chicken and rice'))
    expect(await inPanel().findByRole('alert')).toHaveTextContent(
      new RegExp(`^${text.saveFailed}. ${text.saveFailedDesc}$`)
    )
  })

  it('does not show an old failure when the page is opened again', async () => {
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockResolvedValueOnce({ success: false, error: 'DB_UPDATE_FAILED' })
    await user.click(amount(0.5, 'Chicken and rice'))
    await waitFor(() => expect(inPanel().getByRole('alert')).toHaveTextContent(text.saveFailed))
    await user.click(inPanel().getByRole('button', { name: pageText.close }))
    await user.click(screen.getByRole('button', { name: /^Edit Chicken and rice/ }))
    await findPanel()
    expect(inPanel().queryByRole('alert')).toBeNull()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('says it in a message when a change fails after the page was closed', async () => {
    const user = await logPhoto()
    await findPanel()
    mocks.updateDietLog.mockResolvedValue({ success: false, error: 'DB_UPDATE_FAILED' })
    const release = hold(mocks.updateDietLog)
    await user.click(amount(0.5, 'Chicken and rice'))
    await user.click(inPanel().getByRole('button', { name: pageText.close }))
    await release()
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'destructive', title: text.saveFailed })
      )
    )
    expect(eaten()).toBe('520 eaten')
  })

  describe('that the AI is not sure about', () => {
    const save = (user: ReturnType<typeof userEvent.setup>) => done(user)

    it('shows its foods, stores nothing before Save, and then counts as checked', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      expect(inPanel().getByText(pageText.unsure)).toBeInTheDocument()
      await user.click(inPanel().getByRole('button', { name: text.removeAria('Rice') }))
      expect(mainButton()).toHaveTextContent('Save 285 kcal')
      expect(mocks.saveDietLog).not.toHaveBeenCalled()
      await save(user)
      await waitFor(() => expect(eaten()).toBe('285 eaten'))
      expect(db.foods).toMatchObject([{ id: 'photo-1', food_name: 'Chicken', calories: 285 }])
      expect(mocks.updateDietLog).not.toHaveBeenCalled()
      expect(panel()).toBeNull()
      expect(marks()).toEqual([])
      expect(mocks.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: en.logForm.photo.logged }))
    })

    it('is saved once by two taps that come before the page is drawn again', async () => {
      await logPhoto({ confidence: 0.5 })
      await findPanel()
      const save = mainButton()!
      act(() => {
        fireEvent.click(save)
        fireEvent.click(save)
      })
      await waitFor(() => expect(panel()).toBeNull())
      expect(mocks.saveDietLog).toHaveBeenCalledTimes(1)
      expect(mocks.toast).toHaveBeenCalledTimes(1)
    })

    it('asks before the browser goes back or reloads, until it is saved', async () => {
      const leave = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      expect(leave()).toBe(true)
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      expect(mayLeaveMeals('?')).toBe(false)
      act(() => window.history.back())
      expect(await screen.findByText(pageText.discardAsk)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: pageText.keep }))
      // And again.
      act(() => window.history.back())
      expect(await screen.findByText(pageText.discardAsk)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: pageText.keep }))
      await save(user)
      await waitFor(() => expect(db.foods).toHaveLength(1))
      expect(leave()).toBe(false)
      expect(mayLeaveMeals('?')).toBe(true)
      expect(confirm).toHaveBeenCalledTimes(1)
    })

    it('closes the editor over it with Back first, and asks only then', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      await editNumbers(user)
      await screen.findByLabelText(en.logForm.edit.calories)
      act(() => window.history.back())
      await waitFor(() => expect(screen.queryByLabelText(en.logForm.edit.calories)).toBeNull())
      expect(panel()).not.toBeNull()
      expect(screen.queryByText(pageText.discardAsk)).not.toBeInTheDocument()
      act(() => window.history.back())
      expect(await screen.findByText(pageText.discardAsk)).toBeInTheDocument()
    })

    it('cannot be thrown away with Back while it is being saved', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      const stored = hold(mocks.saveDietLog)
      await save(user)
      const back = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      await act(async () => {
        window.history.back()
        await back
      })
      expect(screen.queryByText(pageText.discardAsk)).not.toBeInTheDocument()
      expect(panel()).not.toBeNull()
      await stored()
      await waitFor(() => expect(panel()).toBeNull())
      expect(db.foods).toHaveLength(1)
    })

    it('does not count for the new day when it waited past midnight', async () => {
      try {
        vi.setSystemTime('2026-12-23T23:30:00-06:00')
        const user = await logPhoto({ confidence: 0.5 })
        await findPanel()
        vi.setSystemTime('2026-12-24T00:30:00-06:00')
        mocks.getDashboardData.mockClear().mockResolvedValue(dashboard())
        act(() => void window.dispatchEvent(new Event('focus')))
        await waitFor(() => expect(mocks.getDashboardData).toHaveBeenCalled())
        await save(user)
        await waitFor(() => expect(db.foods).toHaveLength(1))
        await waitFor(() => expect(panel()).toBeNull())
        expect(mocks.saveDietLog).toHaveBeenCalledWith(expect.anything(), '2026-12-23', '23:30')
        expect(eaten()).toBe('0 eaten')
      } finally {
        vi.useRealTimers()
      }
    })

    it('asks before it is thrown away', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      await user.keyboard('{Escape}')
      expect(screen.getByText(pageText.discardAsk)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: pageText.keep })).toHaveFocus()
      await user.click(screen.getByRole('button', { name: pageText.keep }))
      expect(mainButton()).toHaveTextContent('Save 520 kcal')
      await user.click(inPanel().getByRole('button', { name: pageText.close }))
      await user.click(screen.getByRole('button', { name: pageText.discard }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(db.foods).toEqual([])
      expect(mocks.deleteDietLog).not.toHaveBeenCalled()
    })

    it('takes a name and numbers typed in, without storing it', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      await editNumbers(user)
      const calories = await screen.findByLabelText(en.logForm.edit.calories)
      await user.clear(calories)
      await user.type(calories, '600')
      await user.click(screen.getByRole('button', { name: en.amounts.useNumbers }))
      expect(mainButton()).toHaveTextContent('Save 600 kcal')
      expect(mocks.saveDietLog).not.toHaveBeenCalled()
      expect(mocks.updateDietLog).not.toHaveBeenCalled()
      await user.click(amount(0.5, 'Chicken and rice'))
      await save(user)
      // Half of the 600 that were typed.
      await waitFor(() => expect(db.foods).toMatchObject([{ calories: 300 }]))
    })

    it('is stored once when the first answer was lost and the meal was changed since', async () => {
      const user = await logPhoto({ confidence: 0.5 })
      await findPanel()
      mocks.saveDietLog
        .mockImplementationOnce(async (item: DietLogItem) => {
          db.foods = [item]
          throw new TypeError('Failed to fetch')
        })
        .mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
      await save(user)
      expect(await inPanel().findByRole('alert')).toHaveTextContent(en.logForm.photo.saveFailed)
      await user.click(amount(0.5, 'Chicken and rice'))
      await save(user)
      await waitFor(() => expect(panel()).toBeNull())
      expect(db.foods).toMatchObject([{ id: 'photo-1', calories: 260 }])
      expect(eaten()).toBe('260 eaten')
    })
  })
})

describe('telling the AI what it really is', () => {
  const tell = pageText.tell
  const soup: Partial<ParsedMealPhoto> = {
    id: 'photo-2',
    food_name: 'Tomato soup with bread',
    calories: 270,
    protein: 7,
    carbs: 41,
    fat: 8,
    parts: [
      { name: 'Tomato soup', amount: '1 bowl', calories: 180, protein: 4, carbs: 24, fat: 7 },
      { name: 'Bread', amount: '1 slice', calories: 90, protein: 3, carbs: 17, fat: 1 },
    ],
  }
  const button = (name: string) => inPanel().getByRole('button', { name })
  const answer = (data: Partial<ParsedMealPhoto> = soup) =>
    mocks.parseFoodFromPhoto.mockResolvedValue({ success: true, data: { ...parsed, ...data } })
  const say = async (user: ReturnType<typeof userEvent.setup>, words = 'tomato soup with bread') => {
    await user.click(button(tell.open))
    await user.type(inPanel().getByLabelText(tell.whatIsIt), `${words}{Enter}`)
  }
  const sent = () => {
    const fd = mocks.parseFoodFromPhoto.mock.lastCall![0] as FormData
    return ['caption', 'correction', 'about'].map((name) => fd.get(name))
  }

  it('replaces foods and numbers under the same entry', async () => {
    const user = await logPhoto({}, 'my lunch')
    await findPanel()
    const { id, logged_at } = db.foods[0]!
    answer()
    await say(user)
    await waitFor(() => expect(db.foods[0]!.food_name).toBe('Tomato soup with bread'))
    expect(db.foods).toHaveLength(1)
    expect(db.foods[0]).toMatchObject({ id, logged_at, calories: 270, protein: 7, carbs: 41, fat: 8 })
    expect(mocks.saveDietLog).toHaveBeenCalledTimes(1)
    expect(sent()).toEqual(['my lunch', 'tomato soup with bread', null])
    // What the first answer was, so that the foods that were right keep their numbers.
    const fd = mocks.parseFoodFromPhoto.mock.lastCall![0] as FormData
    expect(JSON.parse(fd.get('first') as string)).toEqual([
      { name: 'Chicken', calories: 285, protein: 43, carbs: 1, fat: 11 },
      { name: 'Rice', calories: 235, protein: 5, carbs: 51, fat: 1 },
    ])
    expect(row('Tomato soup')).toHaveTextContent('1 bowl')
    expect(inPanel().queryByRole('button', { name: /^Chicken/ })).toBeNull()
    expect(eaten()).toBe('270 eaten')
    await waitFor(() => expect(inPanel().queryByLabelText(tell.whatIsIt)).toBeNull())

    // The amounts count from the new numbers.
    await user.click(amount(0.5, 'Tomato soup with bread'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(135))
  })

  it('is an estimate again after the meal was checked', async () => {
    const user = await logPhoto()
    await findPanel()
    await done(user)
    await user.click(screen.getByRole('button', { name: /^Edit Chicken and rice/ }))
    expect(total()).toBe('520 kcal')
    answer()
    await say(user)
    await waitFor(() => expect(total()).toBe(`270 kcal ${pageText.estimate}`))
  })

  it('keeps what was left out, and says which food is meant', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(button(text.removeAria('Rice')))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(285))
    answer({
      food_name: 'Turkey and rice',
      parts: [{ ...parsed.parts[0]!, name: 'Turkey' }, parsed.parts[1]!],
    })
    await user.click(row('Chicken'))
    await user.click(button(tell.notThis('Chicken')))
    await user.type(inPanel().getByLabelText(tell.whatIsPart('Chicken')), 'turkey')
    await user.click(button(tell.send))
    await waitFor(() => expect(db.foods[0]!.food_name).toBe('Turkey'))
    expect(sent()).toEqual([null, 'turkey', 'Chicken'])
    expect(db.foods[0]!.calories).toBe(285)
    expect(button(text.putBackAria('Rice'))).toBeInTheDocument()
  })

  it.each([
    ['fails', { success: false, error: 'AI_UNAVAILABLE' }, en.amounts.aiBusy],
    [
      'gives numbers nobody can believe',
      { success: true, data: { ...parsed, ...soup, problems: ['mismatch'] } },
      tell.unusable,
    ],
  ])('leaves the meal as it was when the AI %s, and offers to try again', async (_, result, reason) => {
    const user = await logPhoto()
    await findPanel()
    const before = db.foods
    mocks.parseFoodFromPhoto.mockResolvedValue(result)
    await say(user)
    expect(await inPanel().findByRole('alert')).toHaveTextContent(`${reason} ${tell.unchanged}`)
    expect(db.foods).toEqual(before)
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    expect(total()).toBe(`520 kcal ${pageText.estimate}`)
    answer()
    await user.click(button(en.common.tryAgain))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(db.foods).toHaveLength(1)
  })

  it('brings the old meal back when the new one is not stored, and does not ask the AI twice', async () => {
    const user = await logPhoto()
    await findPanel()
    answer()
    mocks.updateDietLog.mockResolvedValueOnce({ success: false, error: 'DB_UPDATE_FAILED' })
    await say(user)
    await waitFor(() => expect(inPanel().getByRole('alert')).toHaveTextContent(text.saveFailed))
    expect(total()).toBe(`520 kcal ${pageText.estimate}`)
    expect(row('Chicken')).toHaveTextContent('285')
    await user.click(button(en.common.tryAgain))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(mocks.parseFoodFromPhoto).toHaveBeenCalledTimes(2)
    expect(inPanel().queryByRole('alert')).toBeNull()
  })

  it('drops an answer that comes after the page was closed', async () => {
    const user = await logPhoto()
    await findPanel()
    answer()
    const release = hold(mocks.parseFoodFromPhoto)
    await say(user)
    expect(mainButton()).toBeDisabled()
    await user.click(button(pageText.close))
    expect(panel()).toBeNull()
    await release()
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    expect(eaten()).toBe('520 eaten')
  })

  it('closes only the box with Escape', async () => {
    // As in a new Chrome.
    HTMLElement.prototype.scrollIntoView = vi.fn(async () => {}) as never
    const user = await logPhoto()
    await findPanel()
    await user.click(button(tell.open))
    // An input method dropping a word.
    fireEvent.keyDown(inPanel().getByLabelText(tell.whatIsIt), { key: 'Escape', isComposing: true })
    expect(inPanel().getByLabelText(tell.whatIsIt)).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(inPanel().queryByLabelText(tell.whatIsIt)).toBeNull()
    await user.keyboard('{Escape}')
    expect(panel()).toBeNull()
  })

  it('stores nothing for a meal that is not saved yet', async () => {
    const user = await logPhoto({ confidence: 0.5 })
    await findPanel()
    answer()
    await say(user)
    await waitFor(() => expect(row('Tomato soup')).toBeInTheDocument())
    expect(inPanel().getByText(pageText.notStored)).toBeInTheDocument()
    expect(db.foods).toEqual([])
    await done(user)
    await waitFor(() => expect(db.foods).toHaveLength(1))
    expect(db.foods[0]).toMatchObject({ id: 'photo-1', food_name: 'Tomato soup with bread', calories: 270 })
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
  })

  it('does not send a note that was not about this meal', async () => {
    const user = await logPhoto({}, 'half the rice')
    await findPanel()
    await user.click(button(text.notAboutAria))
    answer()
    await say(user)
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(sent()).toEqual([null, 'tomato soup with bread', null])
  })

  it('sends typed words with the main button too, and is done after that', async () => {
    const user = await logPhoto()
    await findPanel()
    answer()
    await user.click(button(tell.open))
    expect(mainButton()).toHaveTextContent('Done 520 kcal')
    await user.type(inPanel().getByLabelText(tell.whatIsIt), 'tomato soup')
    await user.click(button(tell.sendWords))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(sent()[1]).toBe('tomato soup')
    await waitFor(() => expect(mainButton()).toHaveTextContent('Done 270 kcal'))
    // A moment later, or it would be the second tap of a double tap.
    await new Promise((resolve) => setTimeout(resolve, 500))
    await done(user)
    expect(panel()).toBeNull()
  })

  it.each([
    ['a stored meal', 0.9, 1],
    ['a meal that is not saved yet', 0.5, 0],
  ])('does not take the second tap on it for Done or Save: %s', async (_, confidence, stored) => {
    const user = await logPhoto({ confidence })
    await findPanel()
    mocks.parseFoodFromPhoto.mockResolvedValue({ success: false, error: 'DEMO_LIMIT_REACHED' })
    await user.click(button(tell.open))
    await user.type(inPanel().getByLabelText(tell.whatIsIt), 'tomato soup')
    const taps = userEvent.setup({ delay: null })
    await taps.click(button(tell.sendWords))
    expect(await inPanel().findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(mainButton()).toBeEnabled())
    await taps.click(mainButton()!)
    expect(inPanel().getByRole('alert')).toHaveTextContent(en.errors.DEMO_LIMIT_REACHED!)
    expect(db.foods).toHaveLength(stored)
    // It works again for a tap that is meant.
    await new Promise((resolve) => setTimeout(resolve, 500))
    await done(user)
    await waitFor(() => expect(panel()).toBeNull())
    await waitFor(() => expect(db.foods).toMatchObject([{ calories: 520 }]))
  })

  it('does not hold the user back when the AI fails, or the words are taken back', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(button(tell.open))
    await user.type(inPanel().getByLabelText(tell.whatIsIt), 'x')
    expect(button(tell.sendWords)).toBeInTheDocument()
    await user.clear(inPanel().getByLabelText(tell.whatIsIt))
    expect(mainButton()).toHaveTextContent('Done')
    await user.type(inPanel().getByLabelText(tell.whatIsIt), 'soup')
    await user.click(button(en.common.cancel))
    expect(mainButton()).toHaveTextContent('Done')

    mocks.parseFoodFromPhoto.mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
    await say(user)
    // The meal is stored, so this must not say that nothing was.
    await waitFor(() =>
      expect(inPanel().getByRole('alert')).toHaveTextContent(new RegExp(`^${en.amounts.aiBusy} ${tell.unchanged}$`))
    )
    await done(user)
    expect(panel()).toBeNull()
    expect(db.foods).toMatchObject([{ calories: 520 }])
  })

  it.each([
    ['only the name', undefined],
    ['the name and the calories', '600'],
  ])('keeps a name the user typed: %s', async (_, calories) => {
    const user = await logPhoto()
    await findPanel()
    await editNumbers(user)
    const name = await screen.findByLabelText(en.logForm.edit.foodName)
    await user.clear(name)
    await user.type(name, 'Brunch with Sam')
    if (calories) {
      await user.clear(screen.getByLabelText(en.logForm.edit.calories))
      await user.type(screen.getByLabelText(en.logForm.edit.calories), calories)
    }
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(db.foods[0]!.food_name).toBe('Brunch with Sam'))
    answer()
    await say(user)
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(db.foods[0]!.food_name).toBe('Brunch with Sam')
    expect(inPanel().getByRole('heading', { level: 2 })).toHaveTextContent('Brunch with Sam')
  })

  it('keeps a typed name of a dish that is one food', async () => {
    const user = await logPhoto({
      parts: [{ name: 'Chicken and rice', calories: 520, protein: 48, carbs: 52, fat: 12 }],
    })
    await findPanel()
    for (const [field, value] of [
      ['foodName', 'Brunch with Sam'],
      ['calories', '600'],
    ] as const) {
      await editNumbers(user)
      await editTo(user, en.logForm.edit[field], value)
      await waitFor(() => expect(String(db.foods[0]![field === 'foodName' ? 'food_name' : field])).toBe(value))
    }
    answer()
    await say(user)
    await waitFor(() => expect(db.foods[0]!.calories).toBe(270))
    expect(db.foods[0]!.food_name).toBe('Brunch with Sam')
  })

  it('does not count an amount twice that is chosen and then said', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(amount(0.5, 'Chicken and rice'))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(260))
    answer({
      calories: 250,
      protein: 24,
      carbs: 26,
      fat: 6,
      parts: [{ name: 'Chicken and rice', calories: 250, protein: 24, carbs: 26, fat: 6 }],
    })
    await say(user, 'I only ate half')
    await waitFor(() => expect(db.foods[0]!.calories).toBe(250))
    expect(amount(1, 'Chicken and rice')).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not count the amount of one food twice either, and leaves the others', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(row('Chicken'))
    await user.click(amount(0.5, 'Chicken'))
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(260))
    answer({
      calories: 353,
      protein: 45,
      carbs: 27,
      fat: 12,
      parts: [parsed.parts[0]!, { name: 'Rice', calories: 68, protein: 2, carbs: 26, fat: 1 }],
    })
    await user.click(button(tell.notThis('Rice')))
    await user.type(inPanel().getByLabelText(tell.whatIsPart('Rice')), 'I only had a quarter of it{Enter}')
    await waitFor(() => expect(db.foods[0]!.calories).toBe(143 + 68))
  })

  it.each([
    'soup with half an egg',
    '是番茄汤，我们都吃了',
    '旁边还有薯条，吃了一些',
    'There was also bread, I ate half',
  ])('keeps the chosen amount when more than an amount was said: %s', async (words) => {
    const user = await logPhoto()
    await findPanel()
    await user.click(amount(0.5, 'Chicken and rice'))
    answer()
    await say(user, words)
    await waitFor(() => expect(db.foods[0]!.calories).toBe(135))
  })

  it('keeps the amounts of two foods with the same name apart', async () => {
    const food = (name: string, calories: number) => ({ name, calories, protein: 0, carbs: 0, fat: 0 })
    const all = { calories: 400, protein: 0, carbs: 0, fat: 0 }
    const user = await logPhoto({ ...all, parts: [food('Kimchi', 100), food('Kimchi', 60), food('Pork', 240)] })
    await findPanel()
    await user.click(inPanel().getAllByRole('button', { name: text.removeAria('Kimchi') })[1]!)
    await waitFor(() => expect(db.foods[0]!.calories).toBe(340))
    answer({ ...all, parts: [food('Kimchi', 100), food('Kimchi', 60), food('Tofu', 240)] })
    await say(user, 'tofu, not pork')
    await waitFor(() => expect(inPanel().getByRole('button', { name: /^Tofu/ })).toBeInTheDocument())
    await waitFor(() => expect(db.foods[0]!.calories).toBe(340))
    // The first one is something else: the second is still the one left out.
    answer({ ...all, parts: [food('Radish', 100), food('Kimchi', 60), food('Tofu', 240)] })
    await say(user, 'the first is radish')
    await waitFor(() => expect(inPanel().getByRole('button', { name: /^Radish/ })).toBeInTheDocument())
    expect(db.foods[0]!.calories).toBe(340)
  })

  it('offers no Cancel once the answer is being stored', async () => {
    const user = await logPhoto()
    await findPanel()
    answer()
    const read = hold(mocks.parseFoodFromPhoto)
    const store = hold(mocks.updateDietLog)
    await say(user)
    expect(button(en.common.cancel)).toBeEnabled()
    await read()
    expect(button(tell.saving)).toBeDisabled()
    expect(button(en.common.cancel)).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(inPanel().getByLabelText(tell.whatIsIt)).toBeInTheDocument()
    await store()
    await waitFor(() => expect(inPanel().queryByLabelText(tell.whatIsIt)).toBeNull())
    expect(db.foods).toMatchObject([{ calories: 270 }])
  })
})
