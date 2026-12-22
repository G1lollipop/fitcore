/// <reference types="@testing-library/jest-dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { TrainingMode } from '@/components/training/training-mode'
import type { PlanDay } from '@/lib/plans/types'
import { renderWithQueries as render } from './render-with-queries'
import {
  buildTrainingSessionKey,
  createTrainingSession,
  logSet,
  saveTrainingSession,
} from '@/lib/training/session-state'
import { finishTrainingSession } from '@/app/actions/training'

// Unlike training-mode.test.tsx, the app calendar is not mocked here: the date
// a draft is stored under comes from the real America/Chicago calendar at a
// faked instant, so these tests pin how drafts follow the app's day.

vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))

vi.mock('@/app/actions/training', () => ({
  finishTrainingSession: vi.fn(async (input: { revision: number }) => ({
    success: true,
    workoutLogId: 'w-1',
    revision: input.revision,
  })),
}))

vi.mock('@/components/training/rest-timer', () => ({
  RestTimer: ({ onSkip }: { onSkip: () => void }) => <button onClick={onSkip}>Skip</button>,
}))

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@/lib/i18n/dictionaries/en')
  return {
    useT: () => ({
      common: en.common,
      resilience: en.resilience,
      trainingHistory: en.trainingHistory,
      training: {
        mode: {
          back: 'Back',
          exit: 'Exit',
          discardConfirm: 'Discard workout progress?',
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

const where = { userId: 'user-1', planId: 'plan-1', dayId: '' }
const keyFor = (date: string) => buildTrainingSessionKey({ ...where, date })
const stored = (date: string) => {
  const raw = localStorage.getItem(keyFor(date))
  return raw ? JSON.parse(raw) : null
}
/** The dates of every training draft in storage. */
function storedDates(): string[] {
  const dates: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('fitcore-training-session:')) dates.push(key.split(':').pop()!)
  }
  return dates.sort()
}

function pushDay(): PlanDay {
  return {
    name: 'Push Day',
    rest_day: false,
    exercises: [
      { name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 12, weight: 60 },
      { name: 'Squat', sets: 3, reps_min: 8, reps_max: 10, weight: 80 },
    ],
  }
}

const props = {
  planId: 'plan-1',
  userId: 'user-1',
  day: pushDay(),
  onClose: vi.fn(),
  onFinish: vi.fn(),
}

function logFirstExerciseSet(container: HTMLElement, weight: string, reps: string) {
  const weightInput = container.querySelector('input[placeholder="kg"]') as HTMLInputElement
  const repsInput = container.querySelector('input[placeholder="reps"]') as HTMLInputElement
  fireEvent.change(weightInput, { target: { value: weight } })
  fireEvent.change(repsInput, { target: { value: reps } })
  fireEvent.submit(weightInput.closest('form')!)
}

const at = (iso: string) => vi.setSystemTime(new Date(iso))

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  // Only the clock is faked; the screen's own timers keep running.
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TrainingMode — drafts follow the America/Chicago calendar', () => {
  it('resumes the draft after the screen is reopened, with its request id, revision and sets', async () => {
    // 13:00 in Chicago on 8 July (CDT).
    at('2026-07-08T18:00:00Z')
    const first = render(<TrainingMode {...props} />)
    logFirstExerciseSet(first.container, '60', '8')
    logFirstExerciseSet(first.container, '65', '10')
    const before = stored('2026-07-08')
    first.unmount()

    at('2026-07-08T18:30:00Z')
    const onFinish = vi.fn()
    render(<TrainingMode {...props} onFinish={onFinish} />)

    expect(screen.getByText(/60kg/)).toBeInTheDocument()
    expect(screen.getByText(/65kg/)).toBeInTheDocument()
    expect(storedDates()).toEqual(['2026-07-08'])

    fireEvent.click(screen.getByText('Finish Training'))
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    const sent = vi.mocked(finishTrainingSession).mock.calls[0][0]
    expect(sent.requestId).toBe(before.requestId)
    expect(sent.revision).toBe(2)
    expect(storedDates()).toEqual([])
  })

  it('starts a new workout, and leaves drafts stored under other dates untouched', () => {
    const yesterday = logSet(createTrainingSession('plan-1', pushDay()), 0, 1, 50, 5)
    const tomorrow = logSet(createTrainingSession('plan-1', pushDay()), 0, 1, 55, 5)
    saveTrainingSession(yesterday, { ...where, date: '2026-07-07' })
    saveTrainingSession(tomorrow, { ...where, date: '2026-07-09' })
    const untouched = [
      localStorage.getItem(keyFor('2026-07-07')),
      localStorage.getItem(keyFor('2026-07-09')),
    ]

    // 08:00 in Chicago on 8 July.
    at('2026-07-08T13:00:00Z')
    render(<TrainingMode {...props} />)

    expect(screen.queryByText(/50kg/)).not.toBeInTheDocument()
    expect(screen.queryByText(/55kg/)).not.toBeInTheDocument()
    expect(stored('2026-07-08').exercises[0].completedSets).toEqual([])
    expect([
      localStorage.getItem(keyFor('2026-07-07')),
      localStorage.getItem(keyFor('2026-07-09')),
    ]).toEqual(untouched)
  })

  it('keeps a workout that runs past Chicago midnight, and saves and clears it under the new day', async () => {
    // 23:50 on 7 July in Chicago.
    at('2026-07-08T04:50:00Z')
    const onFinish = vi.fn()
    const { container } = render(<TrainingMode {...props} onFinish={onFinish} />)
    logFirstExerciseSet(container, '60', '8')
    const requestId = stored('2026-07-07').requestId
    expect(stored('2026-07-07').exercises[0].completedSets).toHaveLength(1)

    // 00:10 on 8 July: the next change is stored under the new day.
    at('2026-07-08T05:10:00Z')
    logFirstExerciseSet(container, '65', '6')
    expect(stored('2026-07-08')).toMatchObject({ requestId, revision: 2 })
    expect(stored('2026-07-08').exercises[0].completedSets).toHaveLength(2)

    fireEvent.click(screen.getByText('Finish Training'))
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    const sent = vi.mocked(finishTrainingSession).mock.calls[0][0]
    expect(sent).toMatchObject({ requestId, revision: 2 })
    expect(sent.exercises[0].completedSets).toHaveLength(2)
    expect(stored('2026-07-08')).toBeNull()
    // Current behavior, pinned: the snapshot written before midnight stays
    // under the old day (it is never offered again).
    expect(stored('2026-07-07').exercises[0].completedSets).toHaveLength(1)
  })

  it.each([
    // Autumn change (1 Nov 2026): 23:30 CST on 1 Nov is still the 1st...
    ['2026-11-02T05:30:00Z', '2026-11-01'],
    // ...and 00:10 CST on 2 Nov is the 2nd.
    ['2026-11-02T06:10:00Z', '2026-11-02'],
    // Spring change (14 Mar 2027): 23:30 CST on 13 Mar is still the 13th...
    ['2027-03-14T05:30:00Z', '2027-03-13'],
    // ...and 00:10 CDT on 15 Mar is the 15th.
    ['2027-03-15T05:10:00Z', '2027-03-15'],
  ])('stores a draft started at %s under the Chicago date %s', (instant, date) => {
    at(instant)
    const { container } = render(<TrainingMode {...props} />)
    logFirstExerciseSet(container, '60', '8')
    expect(storedDates()).toEqual([date])
  })

  it("does not resume a draft stored under the next day's date", () => {
    // Left by a device clock that ran ahead (or, before Nov 2026, by the old
    // Asia/Shanghai calendar, which this afternoon already calls 9 July).
    const ahead = logSet(createTrainingSession('plan-1', pushDay()), 0, 1, 55, 5)
    saveTrainingSession(ahead, { ...where, date: '2026-07-09' })
    const untouched = localStorage.getItem(keyFor('2026-07-09'))

    at('2026-07-08T18:00:00Z') // 13:00 in Chicago
    render(<TrainingMode {...props} />)

    expect(screen.queryByText(/55kg/)).not.toBeInTheDocument()
    expect(stored('2026-07-08').exercises[0].completedSets).toEqual([])
    expect(localStorage.getItem(keyFor('2026-07-09'))).toBe(untouched)
  })

  it('starts a fresh workout over an unreadable stored value', () => {
    at('2026-07-08T18:00:00Z')
    localStorage.setItem(keyFor('2026-07-08'), '{"planId": "plan-1", "exercises": [')
    render(<TrainingMode {...props} />)

    expect(screen.getByText('Bench Press')).toBeInTheDocument()
    const replaced = stored('2026-07-08')
    expect(replaced.planId).toBe('plan-1')
    expect(replaced.exercises[0].completedSets).toEqual([])
  })
})

// The device's own time zone must not move a draft to another day. Node applies
// a new process.env.TZ at run time; the offset check proves it took effect.
describe.each([
  ['UTC', 0],
  ['Asia/Shanghai', -480],
  ['America/Los_Angeles', 420],
])('TrainingMode — with the device clock set to %s', (zone, offsetMinutes) => {
  const original = process.env.TZ
  beforeEach(() => {
    process.env.TZ = zone
  })
  afterEach(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })

  it('stores the draft under the Chicago date and resumes it on the same Chicago day', () => {
    // 23:50 on 7 July in Chicago: already 8 July in UTC and Shanghai.
    at('2026-07-08T04:50:00Z')
    expect(new Date().getTimezoneOffset()).toBe(offsetMinutes)
    const first = render(<TrainingMode {...props} />)
    logFirstExerciseSet(first.container, '60', '8')
    expect(storedDates()).toEqual(['2026-07-07'])
    first.unmount()

    at('2026-07-08T04:55:00Z')
    render(<TrainingMode {...props} />)
    expect(screen.getByText(/60kg/)).toBeInTheDocument()
    expect(storedDates()).toEqual(['2026-07-07'])
  })
})
