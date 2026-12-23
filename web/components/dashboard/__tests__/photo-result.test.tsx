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
    restoreDietLog: vi.fn(),
    getDashboardData: vi.fn(),
    toast: vi.fn(),
    quickLog: vi.fn(),
  },
}))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto: mocks.parseFoodFromPhoto }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: mocks.saveDietLog }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: mocks.updateDietLog }))
vi.mock('@/app/actions/logFood', () => ({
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
vi.mock('@/app/actions/logWorkout', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/training-history', () => ({ getWorkoutSets: vi.fn(), getExerciseHistory: vi.fn(async () => []) }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
vi.mock('@/components/layout/app-shell', async () => {
  const { MealPhotoProvider } = await import('@/components/log-form/meal-photo-context')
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
// Record is kept beside Today, hidden, with a total and marks of its own.
const todayPage = () => panel()?.parentElement ?? document.body
const eaten = () => screen.getAllByTestId('calories-eaten')[0]!.textContent
const row = (name: string) => inPanel().getByRole('button', { name: new RegExp(`^${name}`) })
const portionName = (n: number) => (n === 1 ? text.asInPhoto : en.amounts.portionAria(n))
const portion = (n: number) => inPanel().getByRole('button', { name: portionName(n) })
const marks = () => [...todayPage().querySelectorAll('mark')].map((mark) => mark.textContent)

const bar = () => screen.getByLabelText<HTMLInputElement>(en.logForm.quick.homeTitle)
const camera = (withNote = false) =>
  screen.getByRole('button', {
    name: withNote ? en.logForm.photo.note.cameraWithNote : en.logForm.photo.note.camera,
  })

async function open(note = '') {
  const user = userEvent.setup({ delay: null })
  const { container } = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })}
    >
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
  await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
  const input = await screen.findByLabelText(field)
  await user.clear(input)
  await user.type(input, value)
  await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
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
    expect(screen.getByRole('heading', { level: 2, name: en.dashboard.result.title })).toBeInTheDocument()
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

  it('comes back with the corrected portion, still unchecked, after a delete and its Undo', async () => {
    mocks.restoreDietLog.mockImplementation(async (item: DietLogItem) => {
      db.foods = [...db.foods, item]
      return { success: true, data: item }
    })
    const user = await logPhoto()
    await findPanel()
    await user.click(row('Rice'))
    await user.click(portion(0.5))
    await user.click(inPanel().getByRole('button', { name: /^Edit Chicken and rice/ }))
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
      parts: [{ name: 'Bar', ...same }, { name: 'Cookie', ...same }],
    })
    await findPanel()
    const removeLosing = async (name: string, stored: boolean) => {
      for (let i = 0; i < 2; i++) {
        mocks.updateDietLog.mockImplementationOnce(async (id: string, next: DietLogItem) => {
          if (stored) db.foods = [{ ...next, id }]
          throw new TypeError('Failed to fetch')
        })
      }
      await user.click(row(name))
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

  it('opens an unchecked meal as an estimate from "Today\'s meals" too', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(screen.getByRole('button', { name: /Today's meals/ }))
    const sheet = await screen.findByRole('dialog')
    await user.click(await within(sheet).findByRole('button', { name: /Edit Chicken/ }))
    const editor = await screen.findByRole('dialog', { name: en.logForm.edit.dietTitle })
    expect(within(editor).getByText(/^520/)).toHaveTextContent(en.dashboard.overview.estimated)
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
    await user.click(portion(0.5))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(260))
  })

  it('drops the parts when the editor gives the entry an amount the parts had before', async () => {
    const user = await logPhoto({
      parts: [{ name: 'Bar', calories: 520, protein: 48, carbs: 52, fat: 12 }],
    })
    await findPanel()
    await user.click(portion(0.5))
    await user.click(portion(1))
    await waitFor(() => expect(db.foods[0]!.calories).toBe(520))
    await user.click(inPanel().getByRole('button', { name: /Edit Chicken and rice/ }))
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: en.amounts.portionAria(0.5) }))
    await user.click(dialog.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(eaten()).toBe('260 eaten'))
    // They would say 1 portion, of an entry that is now half.
    expect(inPanel().queryByRole('group')).not.toBeInTheDocument()
  })

  it('drops the parts once the entry was edited by hand', async () => {
    const user = await logPhoto()
    await findPanel()
    await user.click(inPanel().getByRole('button', { name: /Edit Chicken and rice/ }))
    await user.click(await screen.findByRole('button', { name: en.amounts.editNumbers }))
    const calories = await screen.findByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '600')
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(inPanel().getByText('600')).toBeInTheDocument())
    expect(marks()).toEqual([])
    expect(inPanel().queryByText(text.partHint(2))).not.toBeInTheDocument()
  })

  describe.each([
    [
      'the result panel',
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(inPanel().getByRole('button', { name: /Edit Chicken and rice/ })),
    ],
    [
      'the "Today\'s meals" sheet',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: /Today's meals/ }))
        const sheet = await screen.findByRole('dialog')
        await user.click(await within(sheet).findByRole('button', { name: /Edit Chicken/ }))
      },
    ],
    [
      'Record',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: 'go to record' }))
        const rows = await screen.findAllByRole('button', { name: /Edit Chicken/ })
        await user.click(rows.at(-1)!)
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
      expect(screen.queryByText(text.partHint(2))).not.toBeInTheDocument()
      await answer()
      expect(db.foods[0]!.calories).toBe(600)
    })

    it('keeps a new name when a portion is changed before the day is read again', async () => {
      const user = await logPhoto()
      await findPanel()
      const answer = hold(mocks.getDashboardData)
      await openEditor(user)
      await editTo(user, en.logForm.edit.foodName, 'Lunch')
      await waitFor(() => expect(mocks.updateDietLog).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(within(document.body).queryByLabelText(en.logForm.edit.foodName)).toBeNull())
      const riceRow = [...document.querySelectorAll('section li button')].find((b) =>
        b.textContent!.startsWith('Rice')
      )!
      fireEvent.click(riceRow)
      fireEvent.click(document.querySelector(`[aria-label="${portionName(0.5)}"]`)!)
      await waitFor(() => expect(db.foods[0]).toMatchObject({ food_name: 'Lunch', calories: 403 }))
      await answer()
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

  describe('text in the log bar', () => {
    const sentNotes = () =>
      mocks.parseFoodFromPhoto.mock.calls.map(([fd]) => (fd as FormData).get('caption'))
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
      await findPanel()
      expect(bar()).toHaveValue('')
      expect(inPanel().getByText('“half the rice”')).toBeInTheDocument()
    })

    it('stays after a failure, and Retry sends it again', async () => {
      mocks.parseFoodFromPhoto
        .mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' })
        .mockResolvedValue(ok)
      const { pick } = await open('half the rice')
      await pick()
      await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(2))
      expect(bar()).toHaveValue('half the rice')
      expect(screen.getByText(en.logForm.photo.note.hint)).toBeInTheDocument()
      await act(async () => mocks.toast.mock.lastCall![0].action.props.onClick())
      await findPanel()
      expect(sentNotes()).toEqual(['half the rice', 'half the rice'])
      expect(bar()).toHaveValue('')
    })

    it('stays when the review is cancelled', async () => {
      mocks.parseFoodFromPhoto.mockResolvedValue({ ...ok, data: { ...parsed, confidence: 0.4 } })
      const { user, pick } = await open('half the rice')
      await pick()
      await user.click(await screen.findByRole('button', { name: en.logForm.photo.cancel }))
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
      await findPanel()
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
      await findPanel()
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
      await findPanel()
      expect(bar()).toHaveValue('an apple')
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
      await findPanel()
      expect(bar()).toHaveValue('')
    })

    const notAbout = () => inPanel().queryByRole('button', { name: text.notAboutAria })
    const undo = () => screen.getByRole('button', { name: en.dashboard.result.undo })

    it('comes back when it was not about the meal, and Undo then leaves it alone', async () => {
      const user = await logPhoto({}, 'bench press 3x10 60kg')
      await findPanel()
      expect(bar()).toHaveValue('')
      await user.click(notAbout()!)
      expect(bar()).toHaveValue('bench press 3x10 60kg')
      expect(bar()).toHaveFocus()
      expect(notAbout()).not.toBeInTheDocument()
      expect(inPanel().getByText(text.fromPhoto)).toBeInTheDocument()

      // Logged by now, or deleted by the user: not a second time.
      await user.clear(bar())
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
      await user.type(bar(), 'an apple')
      await user.click(notAbout()!)
      expect(bar()).toHaveValue('an apple')
      expect(mocks.toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: text.barNotEmpty })
      )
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
      expect(mocks.toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: en.logForm.photo.logged })
      )
    )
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
