/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, screen, fireEvent, waitFor } from '@testing-library/react'
import { TrainingMode } from '@/components/training/training-mode'
import type { PlanDay } from '@/lib/plans/types'
import { finishTraining, renderWithQueries as render } from './render-with-queries'
import { saveTrainingSession, createTrainingSession, logSet } from '@/lib/training/session-state'
import { finishTrainingSession } from '@/app/actions/training'
import { getExerciseHistory } from '@/app/actions/training-history'
import { en } from '@/lib/i18n/dictionaries/en'
import { getTodayDate } from '@/lib/utils/date'

vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))

vi.mock('@/app/actions/training', () => ({
  // By default the server stores whatever snapshot it is sent.
  finishTrainingSession: vi.fn(async (input: { revision: number }) => ({
    success: true,
    workoutLogId: 'w-1',
    revision: input.revision,
  })),
}))

type SaveResult = Awaited<ReturnType<typeof finishTrainingSession>>

/** A save whose reply the test delivers when it chooses to. */
function pendingSave() {
  let resolve!: (result: SaveResult) => void
  const promise = new Promise<SaveResult>((r) => {
    resolve = r
  })
  vi.mocked(finishTrainingSession).mockImplementationOnce(() => promise)
  return { reply: (result: SaveResult) => act(async () => resolve(result)) }
}

/** Log the next set of the first exercise through the on-screen form. */
function logFirstExerciseSet(container: HTMLElement, weight: string, reps: string) {
  const weightInput = container.querySelector('input[placeholder="kg"]') as HTMLInputElement
  const repsInput = container.querySelector('input[placeholder="reps"]') as HTMLInputElement
  fireEvent.change(weightInput, { target: { value: weight } })
  fireEvent.change(repsInput, { target: { value: reps } })
  fireEvent.submit(weightInput.closest('form')!)
}

function storedSession() {
  const raw = localStorage.getItem(`fitcore-training-session:user-1:plan-1::2026-07-08`)
  return raw ? JSON.parse(raw) : null
}

vi.mock('@/lib/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/date')>()),
  getTodayDate: () => '2026-07-08',
}))

vi.mock('@/components/training/rest-timer', () => ({
  RestTimer: ({ onClose }: any) => (
    <div data-testid="rest-timer">
      <button onClick={onClose}>Skip</button>
    </div>
  ),
}))

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@/lib/i18n/dictionaries/en')
  return {
    useT: () => ({
      common: en.common,
      resilience: en.resilience,
      trainingHistory: en.trainingHistory,
      restTimer: en.restTimer,
      training: {
        mode: {
          ...en.training.mode,
          saveFailed: 'Could not save your workout.',
          saveConflict: 'Already saved with different sets.',
        },
      },
    }),
  }
})

vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('framer-motion')>()
  return {
    ...actual,
    AnimatePresence: ({ children }: any) => <>{children}</>,
    motion: {
      div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
      section: ({ children, ...props }: any) => <section {...props}>{children}</section>,
    },
  }
})

function makeDay(exercises: PlanDay['exercises'] = []): PlanDay {
  return {
    name: 'Push Day',
    rest_day: exercises.length === 0,
    exercises,
  }
}

function makeThreeExerciseDay(): PlanDay {
  return makeDay([
    { name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 12, weight: 60 },
    { name: 'Squat', sets: 3, reps_min: 8, reps_max: 10, weight: 80 },
    { name: 'Deadlift', sets: 1, reps_min: 5, reps_max: 5, weight: 100 },
  ])
}

describe('TrainingMode — one exercise at a time + persistence', () => {
  const day = makeThreeExerciseDay()
  const baseProps = {
    planId: 'plan-1',
    userId: 'user-1',
    day,
    onClose: vi.fn(),
    onFinish: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    // Also drop any queued one-off replies, so a failing test cannot hand its
    // leftovers to the next one.
    vi.mocked(finishTrainingSession).mockReset()
  })

  it('renders all exercise names in the document', () => {
    render(<TrainingMode {...baseProps} />)
    expect(screen.getByText('Bench Press')).toBeInTheDocument()
    expect(screen.getByText('Squat')).toBeInTheDocument()
    expect(screen.getByText('Deadlift')).toBeInTheDocument()
  })

  it('does not render pill tab navigation', () => {
    render(<TrainingMode {...baseProps} />)
    const tabs = document.querySelectorAll('[class*="rounded-full"]')
    const exercisePillTabs = Array.from(tabs).filter(
      (el) => el.textContent?.includes('Bench Press') || el.textContent?.includes('Squat')
    )
    expect(exercisePillTabs.length).toBe(0)
  })

  it('renders a Finish Training button', () => {
    render(<TrainingMode {...baseProps} />)
    expect(screen.getByText('Finish Training')).toBeInTheDocument()
  })

  it('restores session from localStorage on mount', () => {
    const today = getTodayDate()
    // Pre-seed localStorage with a session that has 2 completed sets for exercise 0
    const seededDay = makeThreeExerciseDay()
    let session = createTrainingSession('plan-1', seededDay)
    session = logSet(session, 0, 1, 60, 8)
    session = logSet(session, 0, 2, 65, 10)
    saveTrainingSession(session, {
      userId: 'user-1',
      planId: 'plan-1',
      dayId: '',
      date: today,
    })

    render(<TrainingMode {...baseProps} />)

    expect(screen.getByText(/60kg/)).toBeInTheDocument()
    expect(screen.getByText(/65kg/)).toBeInTheDocument()
  })

  it('persists session to localStorage after logging a set', async () => {
    const today = getTodayDate()
    render(<TrainingMode {...baseProps} />)

    const key = `fitcore-training-session:user-1:plan-1::${today}`
    expect(localStorage.getItem(key)).toBeTruthy()

    const parsed = JSON.parse(localStorage.getItem(key)!)
    expect(parsed.planId).toBe('plan-1')
    expect(parsed.dayName).toBe('Push Day')
  })

  it('clears localStorage on finish', async () => {
    const today = getTodayDate()
    const { container } = render(<TrainingMode {...baseProps} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()

    // Wait for the async action to resolve
    await vi.waitFor(() => {
      const key = `fitcore-training-session:user-1:plan-1::${today}`
      expect(localStorage.getItem(key)).toBeNull()
    })
  })

  it('calls onFinish after finishing', async () => {
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()

    await vi.waitFor(() => {
      expect(onFinish).toHaveBeenCalled()
    })
  })

  it('rest timer container is a shrink-0 sibling, not inside the overflow-y-auto scroll area', async () => {
    const { container } = render(<TrainingMode {...baseProps} />)

    const scrollArea = container.querySelector('.overflow-y-auto')
    expect(scrollArea).toBeTruthy()

    const weightInput = container.querySelector('input[placeholder="kg"]') as HTMLInputElement
    expect(weightInput).toBeTruthy()
    fireEvent.change(weightInput, { target: { value: '70' } })

    const repsInput = container.querySelector('input[placeholder="reps"]') as HTMLInputElement
    expect(repsInput).toBeTruthy()
    fireEvent.change(repsInput, { target: { value: '10' } })

    const form = weightInput.closest('form')!
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByTestId('rest-timer')).toBeInTheDocument()
    })

    expect(scrollArea!.contains(screen.getByTestId('rest-timer'))).toBe(false)
    expect(scrollArea!.children.length).toBe(1)
  })

  it('names both ways out: Minimize and Discard', () => {
    render(<TrainingMode {...baseProps} />)
    expect(screen.getByText('Minimize')).toBeInTheDocument()
    expect(screen.getByText('Discard')).toBeInTheDocument()
  })

  it('keeps Discard away from Finish Training, after the last exercise', () => {
    render(<TrainingMode {...baseProps} />)
    const discard = screen.getByText('Discard')
    const after = (el: HTMLElement) => el.compareDocumentPosition(discard) & Node.DOCUMENT_POSITION_FOLLOWING
    expect(after(screen.getByText('Deadlift'))).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Finish Training' }).parentElement).not.toContainElement(discard)
  })

  it('Minimize calls onClose without clearing localStorage', () => {
    const onClose = vi.fn()
    render(<TrainingMode {...baseProps} onClose={onClose} />)

    // Session should be saved on mount
    const today = getTodayDate()
    const key = `fitcore-training-session:user-1:plan-1::${today}`
    expect(localStorage.getItem(key)).toBeTruthy()

    screen.getByText('Minimize').click()
    expect(onClose).toHaveBeenCalledTimes(1)
    // Session should STILL be in localStorage (minimize, not discard)
    expect(localStorage.getItem(key)).toBeTruthy()
  })

  it('Discard clears localStorage after confirm and calls onClose', async () => {
    const onClose = vi.fn()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<TrainingMode {...baseProps} onClose={onClose} />)

    const today = getTodayDate()
    const key = `fitcore-training-session:user-1:plan-1::${today}`
    expect(localStorage.getItem(key)).toBeTruthy()

    screen.getByText('Discard').click()

    await vi.waitFor(() => {
      expect(localStorage.getItem(key)).toBeNull()
    })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    confirmSpy.mockRestore()
  })

  it('Discard does NOT clear if user cancels confirm', () => {
    const onClose = vi.fn()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<TrainingMode {...baseProps} onClose={onClose} />)

    const today = getTodayDate()
    const key = `fitcore-training-session:user-1:plan-1::${today}`

    screen.getByText('Discard').click()
    expect(localStorage.getItem(key)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('Finish clears the saved session and calls onFinish once the save succeeds', async () => {
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')
    const key = `fitcore-training-session:user-1:plan-1::${getTodayDate()}`

    finishTraining()

    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('Finish keeps the saved session and shows an error when the save fails', async () => {
    vi.mocked(finishTrainingSession).mockResolvedValueOnce({
      success: false,
      error: 'DB_INSERT_FAILED',
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')
    const key = `fitcore-training-session:user-1:plan-1::${getTodayDate()}`

    finishTraining()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your workout.')
    expect(onFinish).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBeTruthy()
    // The button is usable again so the user can retry.
    expect(screen.getByText('Finish Training').closest('button')).not.toBeDisabled()
  })

  it('a retry resends the same request id, then clears the session once confirmed', async () => {
    vi.mocked(finishTrainingSession).mockResolvedValueOnce({
      success: false,
      error: 'DB_INSERT_FAILED',
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')
    const key = `fitcore-training-session:user-1:plan-1::${getTodayDate()}`

    finishTraining()
    await screen.findByRole('alert')
    finishTraining()
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))

    const [first, second] = vi.mocked(finishTrainingSession).mock.calls.map(([input]) => input)
    expect(first.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(second.requestId).toBe(first.requestId)
    expect(localStorage.getItem(key)).toBeNull()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reuses the request id of a session restored after the app was closed', async () => {
    const seeded = createTrainingSession('plan-1', makeThreeExerciseDay())
    saveTrainingSession(seeded, {
      userId: 'user-1',
      planId: 'plan-1',
      dayId: '',
      date: getTodayDate(),
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))

    expect(vi.mocked(finishTrainingSession).mock.calls[0][0].requestId).toBe(seeded.requestId)
  })

  it('Finish keeps the saved session when the save request throws', async () => {
    vi.mocked(finishTrainingSession).mockRejectedValueOnce(new Error('network down'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')
    const key = `fitcore-training-session:user-1:plan-1::${getTodayDate()}`

    finishTraining()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBeTruthy()
    errorSpy.mockRestore()
  })

  it('retries the same snapshot after a lost response, then clears the session', async () => {
    // The save may well have committed; the screen only sees the request fail.
    vi.mocked(finishTrainingSession).mockRejectedValueOnce(new Error('fetch failed'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '70', '10')

    finishTraining()
    await screen.findByRole('alert')
    expect(storedSession().exercises[0].completedSets).toHaveLength(1)

    finishTraining()
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))

    // Same id and same revision: the server recognises the same snapshot.
    const [first, second] = vi.mocked(finishTrainingSession).mock.calls.map(([input]) => input)
    expect(second).toEqual(first)
    expect(second.revision).toBe(1)
    expect(storedSession()).toBeNull()
    errorSpy.mockRestore()
  })

  it('keeps a set logged while a save is in flight, and saves it before finishing', async () => {
    const firstSave = pendingSave()
    const secondSave = pendingSave()
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()
    // The first save is on its way; the user logs another set meanwhile.
    logFirstExerciseSet(container, '70', '10')
    await firstSave.reply({ success: true, workoutLogId: 'w-1', revision: 1 })

    // The confirmed save did not include that set: nothing is cleared or
    // closed. The newer snapshot goes out instead, under the same request id.
    await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(2))
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession().exercises[0].completedSets).toHaveLength(2)
    const [first, second] = vi.mocked(finishTrainingSession).mock.calls.map(([input]) => input)
    expect(first.revision).toBe(1)
    expect(first.exercises[0].completedSets).toEqual([{ setNumber: 1, weightKg: 60, reps: 8 }])
    expect(second.requestId).toBe(first.requestId)
    expect(second.revision).toBe(2)
    expect(second.exercises[0].completedSets).toEqual([
      { setNumber: 1, weightKg: 60, reps: 8 },
      { setNumber: 2, weightKg: 70, reps: 10 },
    ])

    // Only once the server holds everything on screen does the session go.
    await secondSave.reply({ success: true, workoutLogId: 'w-1', revision: 2 })
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    expect(storedSession()).toBeNull()
  })

  it('keeps a set logged during a save when saving it then fails', async () => {
    const firstSave = pendingSave()
    vi.mocked(finishTrainingSession).mockResolvedValueOnce({
      success: false,
      error: 'DB_INSERT_FAILED',
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()
    logFirstExerciseSet(container, '70', '10')
    await firstSave.reply({ success: true, workoutLogId: 'w-1', revision: 1 })

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession().revision).toBe(2)
    expect(storedSession().exercises[0].completedSets).toHaveLength(2)
    expect(screen.getByText(/70kg/)).toBeInTheDocument()
  })

  it('a late reply does not clear a session that was resumed and edited meanwhile', async () => {
    const firstSave = pendingSave()
    const onFinish = vi.fn()
    const first = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(first.container, '60', '8')
    finishTraining()

    // Minimize while the save is in flight, resume, and log another set.
    first.unmount()
    const resumed = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(resumed.container, '70', '10')

    await firstSave.reply({ success: true, workoutLogId: 'w-1', revision: 1 })

    // The reply confirms the older snapshot only: the resumed session and its
    // new set stay, and the screen showing them is not closed.
    expect(storedSession().revision).toBe(2)
    expect(storedSession().exercises[0].completedSets).toHaveLength(2)
    expect(onFinish).not.toHaveBeenCalled()
    expect(screen.getByText(/70kg/)).toBeInTheDocument()
  })

  it('does not clear the session when the reply is about a revision that was not submitted', async () => {
    vi.mocked(finishTrainingSession).mockResolvedValueOnce({
      success: true,
      workoutLogId: 'w-1',
      revision: 5,
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')

    finishTraining()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession()).not.toBeNull()
  })

  it('a reply reporting revision 2 does not clear local revision 2 when revision 1 was submitted', async () => {
    const firstSave = pendingSave()
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)

    // Revision 1 is submitted; a second set then takes the screen to revision 2.
    logFirstExerciseSet(container, '70', '10')
    finishTraining()
    logFirstExerciseSet(container, '75', '8')
    expect(vi.mocked(finishTrainingSession).mock.calls[0][0].revision).toBe(1)
    expect(storedSession().revision).toBe(2)

    // The reply says revision 2 is stored — someone else's revision 2: this
    // screen's second set has never been sent anywhere.
    await firstSave.reply({ success: true, workoutLogId: 'w-1', revision: 2 })

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession().revision).toBe(2)
    expect(storedSession().exercises[0].completedSets).toHaveLength(2)
    expect(screen.getByText(/75kg/)).toBeInTheDocument()
  })

  it('keeps the session and shows a conflict when the server holds a different save', async () => {
    vi.mocked(finishTrainingSession).mockResolvedValueOnce({
      success: false,
      error: 'SAVE_CONFLICT',
    })
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '70', '10')

    finishTraining()

    // A conflict is told apart from an ordinary failed save.
    expect(await screen.findByRole('alert')).toHaveTextContent('Already saved with different sets.')
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession().revision).toBe(1)
    expect(storedSession().exercises[0].completedSets).toHaveLength(1)
    expect(screen.getByText(/70kg/)).toBeInTheDocument()
    expect(screen.getByText('Finish Training').closest('button')).not.toBeDisabled()
  })

  it('keeps sets logged during a save that comes back as a conflict', async () => {
    const firstSave = pendingSave()
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '70', '10')

    finishTraining()
    logFirstExerciseSet(container, '75', '8')
    await firstSave.reply({ success: false, error: 'SAVE_CONFLICT' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Already saved with different sets.')
    expect(onFinish).not.toHaveBeenCalled()
    expect(storedSession().exercises[0].completedSets).toHaveLength(2)
  })

  it("does not clear another tab's copy that has the same revision but different sets", async () => {
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
    logFirstExerciseSet(container, '70', '10')

    // Another tab, working from the same session, logged a different first set
    // and wrote its copy to the shared storage last.
    const key = `fitcore-training-session:user-1:plan-1::${getTodayDate()}`
    const otherTab = storedSession()
    otherTab.exercises[0].completedSets[0].weightKg = 100
    localStorage.setItem(key, JSON.stringify(otherTab))

    // This tab's save is confirmed (default reply: stored as sent).
    finishTraining()
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))

    // Same request id, same revision — but not what was saved, so it stays.
    expect(vi.mocked(finishTrainingSession).mock.calls[0][0].revision).toBe(otherTab.revision)
    expect(storedSession()).toEqual(otherTab)
  })

  describe('finishing with sets left', () => {
    const question = () => screen.queryByRole('dialog')
    const button = (name: string) => screen.getByRole('button', { name })

    it('asks first, says how many are left, and saves nothing until the answer', async () => {
      const onFinish = vi.fn()
      const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
      logFirstExerciseSet(container, '60', '8')

      fireEvent.click(button('Finish Training'))
      expect(question()).toHaveTextContent('6 sets left. Finish anyway?')
      expect(question()).toHaveTextContent('Only the set you logged is saved.')
      expect(finishTrainingSession).not.toHaveBeenCalled()

      fireEvent.click(button('Finish anyway'))
      await waitFor(() => expect(onFinish).toHaveBeenCalledWith({ done: 1, left: 6, minutes: null, best: [] }))
      expect(finishTrainingSession).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['Keep training', () => fireEvent.click(button('Keep training'))],
      ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ])('goes on with the workout after %s, and asks again the next time', (_how, leave) => {
      const { container } = render(<TrainingMode {...baseProps} />)
      logFirstExerciseSet(container, '60', '8')
      fireEvent.click(button('Finish Training'))
      leave()
      expect(question()).toBeNull()
      expect(finishTrainingSession).not.toHaveBeenCalled()

      logFirstExerciseSet(container, '60', '8')
      expect(storedSession().exercises[0].completedSets).toHaveLength(2)
      fireEvent.click(button('Finish Training'))
      expect(question()).toHaveTextContent('5 sets left')
      expect(question()).toHaveTextContent('Only the 2 sets you logged are saved.')
    })

    it('does not ask again when a failed save is tried again, unless sets were added', async () => {
      const fail = { success: false as const, error: 'DB_INSERT_FAILED' }
      vi.mocked(finishTrainingSession).mockResolvedValueOnce(fail).mockResolvedValueOnce(fail)
      const { container } = render(<TrainingMode {...baseProps} />)
      logFirstExerciseSet(container, '60', '8')
      finishTraining()
      await screen.findByRole('alert')

      fireEvent.click(button('Finish Training'))
      expect(question()).toBeNull()
      await waitFor(() => expect(finishTrainingSession).toHaveBeenCalledTimes(2))
      await screen.findByRole('alert')

      logFirstExerciseSet(container, '60', '8')
      fireEvent.click(button('Finish Training'))
      expect(question()).toHaveTextContent('5 sets left')
    })

    it('does not let extra sets of one exercise stand in for another', () => {
      const { container } = render(
        <TrainingMode {...baseProps} day={makeDay([{ ...day.exercises[2] }, { ...day.exercises[2], name: 'Row' }])} />
      )
      logFirstExerciseSet(container, '100', '5')
      fireEvent.click(button('Add a set'))
      logFirstExerciseSet(container, '100', '5')
      fireEvent.click(button('Finish Training'))
      expect(question()).toHaveTextContent('1 set left. Finish anyway?')
    })
  })

  it('finishes a complete workout in one tap, and reports time and bests', async () => {
    vi.mocked(getExerciseHistory).mockResolvedValueOnce([
      {
        key: 'deadlift',
        lastDate: '2026-07-01',
        lastSets: [{ weightKg: 95, reps: 5 }],
        bests: [{ weightKg: 95, reps: 5 }],
      },
    ])
    vi.mocked(finishTrainingSession).mockImplementationOnce(async ({ revision }) => ({
      success: true,
      workoutLogId: 'w-1',
      revision,
      durationMinutes: 52,
    }))
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...baseProps} day={makeDay([day.exercises[2]])} onFinish={onFinish} />)
    await screen.findByText(/Last time/)
    logFirstExerciseSet(container, '100', '5')
    fireEvent.click(screen.getByRole('button', { name: 'Finish Training' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(onFinish).toHaveBeenCalledWith({ done: 1, left: 0, minutes: 52, best: ['Deadlift'] }))
  })

  it.each([
    [{ done: 13, left: 0, minutes: 52, best: ['Bench Press'] }, '13 sets in 52 min. Best yet: Bench Press.'],
    [{ done: 4, left: 9, minutes: 1, best: [] }, '4 sets in 1 min, 9 skipped.'],
    [{ done: 1, left: 0, minutes: null, best: ['Bench Press', 'Row'] }, '1 set. Best yet: Bench Press and Row.'],
    [{ done: 9, left: 0, minutes: 30, best: ['A', 'B', 'C'] }, '9 sets in 30 min. Best yet: 3 exercises.'],
  ])('sums up %o', (summary, text) => {
    expect(en.training.mode.summary(summary)).toBe(text)
  })

  it('shows one exercise, moves on when its sets are done, and ends with Finish', () => {
    const { container } = render(<TrainingMode {...baseProps} />)
    expect(screen.getAllByPlaceholderText('kg')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Bench Press' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log set 1' })).toHaveAttribute('form')

    for (let i = 0; i < 3; i++) logFirstExerciseSet(container, '22.5', '8')
    expect(storedSession().exercises[0].completedSets[0].weightKg).toBe(22.5)
    expect(container.querySelector('form')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Next: Squat' }))
    expect(screen.getByRole('heading', { name: 'Squat' })).toBeInTheDocument()
    for (let i = 0; i < 3; i++) logFirstExerciseSet(container, '80', '8')
    fireEvent.click(screen.getByRole('button', { name: 'Next: Deadlift' }))
    logFirstExerciseSet(container, '100', '5')
    expect(storedSession().exercises.map((e: any) => e.completedSets.length)).toEqual([3, 3, 1])

    // Nothing left to log: Finish is the only main action, and there is one of it.
    expect(screen.queryByRole('button', { name: /^(Log set|Next)/ })).not.toBeInTheDocument()
    expect(screen.getAllByText('Finish Training')).toHaveLength(1)
  })

  it('does not turn the Next button into the one that logs a set', () => {
    // A browser submits a form after the click handler has run, so a button that
    // became the submit button by then would log a set. jsdom under `act` does not
    // show that; that they are two elements is what prevents it.
    const { container } = render(<TrainingMode {...baseProps} />)
    for (let i = 0; i < 3; i++) logFirstExerciseSet(container, '60', '8')
    const next = screen.getByRole('button', { name: 'Next: Squat' })
    fireEvent.click(next)
    expect(screen.getByRole('button', { name: 'Log set 1' })).not.toBe(next)
    expect(next).not.toBeInTheDocument()
  })

  it('jumps to another exercise and back without losing sets', () => {
    const { container } = render(<TrainingMode {...baseProps} />)
    logFirstExerciseSet(container, '70', '10')
    fireEvent.click(screen.getByRole('button', { name: /Deadlift/ }))
    logFirstExerciseSet(container, '100', '5')
    expect(storedSession().exercises.map((e: any) => e.completedSets.length)).toEqual([1, 0, 1])
    fireEvent.click(screen.getByRole('button', { name: /Bench Press.*1 of 3 done/ }))
    expect(screen.getByText(/70kg/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log set 2' })).toBeInTheDocument()
  })

  it('cannot finish until a set is logged, nor after the last one is removed', () => {
    const { container } = render(<TrainingMode {...baseProps} />)
    const finish = () => screen.getByText('Finish Training').closest('button')!
    expect(finish()).toBeDisabled()
    fireEvent.click(finish())
    expect(finishTrainingSession).not.toHaveBeenCalled()

    logFirstExerciseSet(container, '60', '8')
    expect(finish()).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove set 1' }))
    expect(finish()).toBeDisabled()
  })

  it.each([
    [
      'an answer that is not one',
      () => Promise.reject(new Error('An unexpected response was received from the server.')),
    ],
    ['an ended sign-in', () => Promise.resolve({ success: false, error: 'UNAUTHORIZED' })],
  ])('suggests signing in again after %s', async (_what, reply) => {
    vi.mocked(finishTrainingSession).mockImplementationOnce(reply as typeof finishTrainingSession)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<TrainingMode {...baseProps} />)
    logFirstExerciseSet(container, '60', '8')
    finishTraining()
    expect(await screen.findByRole('alert')).toHaveTextContent(/sign in again/)
    errorSpy.mockRestore()
  })

  describe('when the browser blocks or fills its storage', () => {
    const refuse = () => {
      throw new DOMException('no', 'QuotaExceededError')
    }
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('opens, warns, and still saves the workout', async () => {
      for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
        vi.spyOn(Storage.prototype, method).mockImplementation(refuse)
      }
      const onFinish = vi.fn()
      const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
      expect(screen.getByRole('status')).toHaveTextContent(/not keeping a copy/)

      logFirstExerciseSet(container, '60', '8')
      finishTraining()
      await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    })

    it('asks before Minimize throws away sets that are nowhere else', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const onClose = vi.fn()
      const { container } = render(<TrainingMode {...baseProps} onClose={onClose} />)
      logFirstExerciseSet(container, '60', '8')

      fireEvent.click(screen.getByText('Minimize'))
      expect(onClose).not.toHaveBeenCalled()
      confirmSpy.mockReturnValue(true)
      fireEvent.click(screen.getByText('Minimize'))
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('leaves no older draft behind once the workout is saved', async () => {
      const onFinish = vi.fn()
      const { container } = render(<TrainingMode {...baseProps} onFinish={onFinish} />)
      logFirstExerciseSet(container, '60', '8')
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
      logFirstExerciseSet(container, '65', '8')
      expect(storedSession().revision).toBe(1)

      finishTraining()
      await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
      expect(storedSession()).toBeNull()
    })
  })
})
