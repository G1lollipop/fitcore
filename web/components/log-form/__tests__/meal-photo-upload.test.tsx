import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import { CoachProvider } from '@/components/ai-chat/coach-context'
import { Toaster } from '@/components/ui/toaster'
import { toast, useToast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { PhotoRows } from '@/components/dashboard/photo-rows'
import { MealPhotoProvider } from '../meal-photo-context'
import { MealPhotoUpload } from '../meal-photo-upload'

const { parseFoodFromPhoto, saveDietLog, updateDietLog, deleteDietLog } = vi.hoisted(() => ({
  parseFoodFromPhoto: vi.fn(),
  saveDietLog: vi.fn(),
  updateDietLog: vi.fn(),
  deleteDietLog: vi.fn(),
}))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto }))
vi.mock('@/app/actions/food-log', () => ({
  saveDietLog,
  updateDietLog,
  deleteDietLog,
  restoreDietLog: vi.fn(),
}))
vi.mock('@/app/actions/workout-log', () => ({ deleteWorkoutLog: vi.fn(), restoreWorkoutLog: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/lib/analytics/logging-events', () => ({
  trackLoggingEvent: vi.fn(),
  elapsedLoggingMs: () => 0,
}))

const text = en.logForm.photo

const meal = (food_name: string, confidence: number): ParsedMealPhoto => ({
  id: `id-${food_name}`,
  food_name,
  calories: 520,
  protein: 30,
  carbs: 50,
  fat: 15,
  logged_at: '2026-07-08T18:00:00.000Z',
  confidence,
  parts: [{ name: food_name, calories: 520, protein: 30, carbs: 50, fat: 15 }],
  fromLabel: false,
  problems: [],
})
const read = (food: string, confidence: number) => ({ success: true, data: meal(food, confidence) })

/** An answer from the model that arrives when the test says so. */
function pendingAnswer() {
  let resolve!: (value: unknown) => void
  parseFoodFromPhoto.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
  return (value: unknown) => act(async () => resolve(value))
}

const client = new QueryClient()
function Page() {
  return (
    <QueryClientProvider client={client}>
      <CoachProvider>
        <MealPhotoProvider>
          <MealPhotoUpload />
          <PhotoRows />
          <Toaster />
        </MealPhotoProvider>
      </CoachProvider>
    </QueryClientProvider>
  )
}

function open() {
  const { container } = render(<Page />)
  const user = userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime })
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  const pick = (name = 'lunch.jpg') =>
    user.upload(input, new File([name], name, { type: 'image/jpeg' }))
  return { user, input, pick }
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const foodName = () => screen.findByRole('heading', { level: 2 })
const save = () => screen.getByRole('button', { name: /^Save / })

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.clearAllMocks()
  parseFoodFromPhoto.mockReset()
  saveDietLog.mockReset().mockImplementation(async (item) => ({ success: true, data: item }))
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100 }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['jpeg'], { type: 'image/jpeg' }))
  )
  // Radix's swipe handling calls this; jsdom does not have it.
  Element.prototype.hasPointerCapture = () => false
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  // The toast list outlives the page.
  const { result } = renderHook(() => useToast())
  act(() => result.current.dismiss())
  vi.advanceTimersByTime(10_000)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('logging a meal photo', () => {
  it('opens the review itself when the AI is unsure, and keeps it until the user decides', async () => {
    parseFoodFromPhoto.mockResolvedValue(read('Mystery stew', 0.4))
    const { user, pick } = open()
    await pick()

    expect(await foodName()).toHaveTextContent('Mystery stew')
    await wait(60_000)
    // A stray tap beside the dialog must not throw the meal away either.
    await user.click(document.querySelector('[data-slot="dialog-overlay"]')!)
    expect(await foodName()).toHaveTextContent('Mystery stew')
    expect(saveDietLog).not.toHaveBeenCalled()

    await user.click(save())
    await waitFor(() => expect(saveDietLog).toHaveBeenCalledTimes(1))
    expect(saveDietLog.mock.calls[0]![0]).toMatchObject({ food_name: 'Mystery stew', calories: 520 })
  })

  it('stores a meal that waited at the time and on the day of its photo', async () => {
    parseFoodFromPhoto.mockResolvedValue(read('Mystery stew', 0.4))
    vi.setSystemTime(new Date('2026-12-23T23:30:20-06:00'))
    const { user, pick } = open()
    await pick()
    await foodName()
    vi.setSystemTime(new Date('2026-12-24T00:30:00-06:00'))
    await user.click(save())
    await waitFor(() => expect(saveDietLog).toHaveBeenCalledTimes(1))
    const [item, ...when] = saveDietLog.mock.calls[0]!
    expect(when).toEqual(['2026-12-23', '23:30'])
    expect(item.logged_at).toMatch(/^2026-12-24T05:30:/)
    // Today does not show it, so the message says where it is.
    expect(await screen.findByText(/Mystery stew.*Wed, Dec 23/)).toBeInTheDocument()
  })

  describe('a sure photo whose save is tried again after midnight', () => {
    const start = async (first: () => Promise<unknown>) => {
      parseFoodFromPhoto.mockResolvedValue(read('Chicken bowl', 0.9))
      saveDietLog.mockImplementationOnce(first)
      vi.setSystemTime(new Date('2026-12-23T23:30:20-06:00'))
      const { user, pick } = open()
      await pick()
      const retry = await screen.findByRole('button', { name: text.retry })
      vi.setSystemTime(new Date('2026-12-24T00:30:00-06:00'))
      return () => user.click(retry)
    }

    it('is stored on the day of the photo, and the message says so', async () => {
      const retry = await start(async () => ({ success: false, error: 'DB_INSERT_FAILED' }))
      await retry()
      await waitFor(() => expect(saveDietLog).toHaveBeenCalledTimes(2))
      const [item, ...when] = saveDietLog.mock.calls[1]!
      expect(when).toEqual(['2026-12-23', '23:30'])
      expect(item.logged_at).toMatch(/^2026-12-24T05:30:/)
      expect(await screen.findByText(/Chicken bowl.*Wed, Dec 23/)).toBeInTheDocument()
      expect(updateDietLog).not.toHaveBeenCalled()
    })

    it('counts as stored when only the first answer was lost', async () => {
      const retry = await start(async () => {
        throw new TypeError('Failed to fetch')
      })
      // It is there with the seconds of the photo, so the server refuses another time.
      saveDietLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
      updateDietLog.mockResolvedValueOnce({ success: true })
      await retry()
      expect(await screen.findByText(/Chicken bowl.*Wed, Dec 23/)).toBeInTheDocument()
      expect(screen.queryByText(text.saveFailed)).not.toBeInTheDocument()
    })
  })

  it('keeps the exact time of the photo on the same day, without choosing a day', async () => {
    parseFoodFromPhoto.mockResolvedValue(read('Mystery stew', 0.4))
    vi.setSystemTime(new Date('2026-12-23T12:00:20-06:00'))
    const { user, pick } = open()
    await pick()
    await foodName()
    vi.setSystemTime(new Date('2026-12-23T15:00:00-06:00'))
    await user.click(save())
    await waitFor(() => expect(saveDietLog).toHaveBeenCalledTimes(1))
    const [item, ...when] = saveDietLog.mock.calls[0]!
    expect(when).toEqual([])
    expect(item.logged_at).toMatch(/^2026-12-23T18:00:/)
  })

  it('asks about the meal in sight when the user goes back, not about the next one too', async () => {
    parseFoodFromPhoto
      .mockResolvedValueOnce(read('Stew', 0.4))
      .mockResolvedValueOnce(read('Curry', 0.4))
    const { user, input, pick } = open()
    await pick()
    await foodName()
    const file = new File(['b'], 'b.jpg', { type: 'image/jpeg' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })))
    await waitFor(() => expect(parseFoodFromPhoto).toHaveBeenCalledTimes(2))
    await wait(600)
    const { discard, discardAsk } = en.dashboard.mealPage
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')))
    await user.click(await screen.findByRole('button', { name: discard }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Curry' })).toBeInTheDocument()
    expect(screen.queryByText(discardAsk)).not.toBeInTheDocument()
    // It asks once it is in sight.
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')))
    expect(await screen.findByText(discardAsk)).toBeInTheDocument()
  })

  it('reviews two unsure photos one after the other', async () => {
    parseFoodFromPhoto
      .mockResolvedValueOnce(read('Stew', 0.4))
      .mockResolvedValueOnce(read('Curry', 0.4))
    const { user, input, pick } = open()
    await pick()
    expect(await foodName()).toHaveTextContent('Stew')
    // The first page is still open when the second answer arrives.
    await act(async () => {
      Object.defineProperty(input, 'files', {
        value: [new File(['b'], 'b.jpg', { type: 'image/jpeg' })],
        configurable: true,
      })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await waitFor(() => expect(parseFoodFromPhoto).toHaveBeenCalledTimes(2))
    expect(await foodName()).toHaveTextContent('Stew')

    await user.click(save())
    await waitFor(async () => expect(await foodName()).toHaveTextContent('Curry'))
  })

  it('says that it reads the photo until there is an answer, whatever else is announced', async () => {
    const answer = pendingAnswer()
    const { pick } = open()
    await pick()

    expect(await screen.findByText(text.reading)).toBeInTheDocument()
    await wait(30_000)
    expect(screen.getByText(text.reading)).toBeInTheDocument()
    act(() => void toast({ title: 'Settings saved' }))
    expect(screen.getByText('Settings saved')).toBeInTheDocument()
    expect(screen.getByText(text.reading)).toBeInTheDocument()

    await answer(read('Rice bowl', 0.9))
    await waitFor(() => expect(screen.queryByText(text.reading)).not.toBeInTheDocument())
    expect(screen.getByText(text.logged)).toBeInTheDocument()
  })

  it('keeps a failed photo and reads it again on Retry, only when tapped', async () => {
    parseFoodFromPhoto
      .mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' })
      .mockResolvedValueOnce(read('Rice bowl', 0.9))
    const { user, pick } = open()
    await pick()

    expect(await screen.findByText(text.recognizeFailed)).toBeInTheDocument()
    await wait(60_000)
    expect(parseFoodFromPhoto).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: text.retry }))
    expect(await screen.findByText(text.logged)).toBeInTheDocument()
    expect(parseFoodFromPhoto).toHaveBeenCalledTimes(2)
    const photo = (call: number) => (parseFoodFromPhoto.mock.calls[call]![0] as FormData).get('photo')
    expect((photo(1) as File).size).toBe((photo(0) as File).size)
  })

  it('says what to do when the connection fails, not what the browser threw', async () => {
    parseFoodFromPhoto.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { user, pick } = open()
    await pick()
    expect(await screen.findByText(en.errors.NO_ANSWER!)).toBeInTheDocument()

    parseFoodFromPhoto.mockResolvedValueOnce(read('Rice bowl', 0.9))
    saveDietLog.mockRejectedValueOnce(new Error('An error occurred in the Server Components render'))
    await user.click(screen.getByRole('button', { name: text.retry }))
    expect(await screen.findByText(en.errors.UNEXPECTED_ANSWER!)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: text.retry }))
    expect(await screen.findByText(text.logged)).toBeInTheDocument()
  })

  it('asks for another photo when this one cannot be opened', async () => {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new DOMException('The source image could not be decoded.')
    })
    const { pick } = open()
    await pick()
    expect(await screen.findByText(en.errors.PHOTO_UNUSABLE!)).toBeInTheDocument()
    // The same photo would only fail again.
    expect(screen.queryByRole('button', { name: text.retry })).not.toBeInTheDocument()
    expect(parseFoodFromPhoto).not.toHaveBeenCalled()
  })

  it('keeps the review open when the connection fails while saving', async () => {
    parseFoodFromPhoto.mockResolvedValue(read('Mystery stew', 0.4))
    saveDietLog.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { user, pick } = open()
    await pick()
    await foodName()
    await user.click(save())
    expect(await screen.findByText(new RegExp(en.errors.NO_ANSWER!))).toBeInTheDocument()
    expect(await foodName()).toHaveTextContent('Mystery stew')
    expect(save()).toBeEnabled()
  })

  it.each([
    ['deletes it when its save got no answer: it may be stored', new TypeError('Failed to fetch'), 1],
    ['deletes nothing when its save was refused', undefined, 0],
  ])('leaves no meal behind that is discarded, and %s', async (_, lost, deletes) => {
    deleteDietLog.mockReset().mockResolvedValue({ success: true })
    parseFoodFromPhoto.mockResolvedValue(read('Mystery stew', 0.4))
    if (lost) saveDietLog.mockRejectedValueOnce(lost)
    else saveDietLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const { user, pick } = open()
    await pick()
    await foodName()
    await user.click(save())
    await waitFor(() => expect(save()).toBeEnabled())
    await user.keyboard('{Escape}')
    const { discard, discardAsk } = en.dashboard.mealPage
    expect(await screen.findByText(discardAsk)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: discard }))
    await waitFor(() => expect(deleteDietLog).toHaveBeenCalledTimes(deletes))
    if (deletes) expect(deleteDietLog).toHaveBeenCalledWith(saveDietLog.mock.calls[0]![0].id)
  })

  it('retries only the save when the photo was read but could not be saved', async () => {
    parseFoodFromPhoto.mockResolvedValue(read('Rice bowl', 0.9))
    saveDietLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const { user, pick } = open()
    await pick()

    expect(await screen.findByText(text.saveFailed)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: text.retry }))

    expect(await screen.findByText(text.logged)).toBeInTheDocument()
    expect(parseFoodFromPhoto).toHaveBeenCalledTimes(1)
    // The same id, so a save that did go through cannot be stored twice.
    expect(saveDietLog.mock.calls[1]![0].id).toBe(saveDietLog.mock.calls[0]![0].id)
  })

  it('offers to sign up, not Retry, once a demo account has used its AI allowance', async () => {
    parseFoodFromPhoto.mockResolvedValue({ success: false, error: 'DEMO_LIMIT_REACHED' })
    const { pick } = open()
    await pick()
    expect(await screen.findByText(text.recognizeFailed)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.retry })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.demo.signUp })).toBeInTheDocument()
  })

  it('reads a photo as soon as it is picked, and shows it until there is an answer', async () => {
    const answer = pendingAnswer()
    const { pick } = open()
    await pick()
    await waitFor(() => expect(parseFoodFromPhoto).toHaveBeenCalledTimes(1))
    expect(screen.getByAltText(en.dashboard.photoResult.photoAlt)).toBeInTheDocument()
    expect((parseFoodFromPhoto.mock.calls[0]![0] as FormData).has('caption')).toBe(false)
    await answer(read('Rice bowl', 0.9))
    await waitFor(() => expect(screen.queryByText(text.reading)).not.toBeInTheDocument())
  })

  it.each([
    [['mismatch'] as const, 'do not match'],
    [['calories', 'fat'] as const, 'calories, fat'],
  ])('asks before saving when the numbers are not believable (%s), however sure the AI is', async (problems, reason) => {
    parseFoodFromPhoto.mockResolvedValue({
      success: true,
      data: { ...meal('Rice bowl', 0.95), problems: [...problems] },
    })
    const { user, pick } = open()
    await pick()
    expect(await foodName()).toHaveTextContent('Rice bowl')
    expect(screen.getByText(new RegExp(reason))).toBeInTheDocument()
    expect(saveDietLog).not.toHaveBeenCalled()
    await user.click(save())
    await waitFor(() => expect(saveDietLog).toHaveBeenCalledTimes(1))
  })

  it('lets a phone offer its photo library, not only the camera', () => {
    const { input } = open()
    expect(input).not.toHaveAttribute('capture')
    expect(input).toHaveAttribute('accept', 'image/*')
  })
})
