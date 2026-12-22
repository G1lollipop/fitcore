/// <reference types="@testing-library/jest-dom" />
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanDay } from '@/lib/plans/types'
import { TrainingMode } from '@/components/training/training-mode'
import { renderWithQueries } from './render-with-queries'

vi.mock('@/app/actions/training', () => ({
  finishTrainingSession: vi.fn(async (input: { revision: number }) => ({
    success: true,
    workoutLogId: 'w-1',
    revision: input.revision,
  })),
}))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn(async () => []) }))

// The real training screen, with stand-ins for what the phone provides.
const tones = vi.fn()
const closeSound = vi.fn(async () => {})
const vibrate = vi.fn()
const release = vi.fn(async () => {})
const requestLock = vi.fn(async () => ({ released: false, release }))
let soundState: AudioContextState = 'running'

class FakeAudioContext {
  get state() {
    return soundState
  }
  currentTime = 0
  destination = {}
  resume = vi.fn(async () => {})
  close = closeSound
  createGain = () => ({
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: (to: unknown) => to,
  })
  createOscillator = () => ({
    frequency: {},
    connect: (to: unknown) => to,
    start: tones,
    stop: vi.fn(),
  })
}

const day: PlanDay = {
  name: 'Push',
  rest_day: false,
  exercises: [
    { name: 'Bench Press', sets: 3, reps_min: 6, reps_max: 8, weight: 70 },
    { name: 'Overhead Press', sets: 1, reps_min: 8, reps_max: 10, weight: 40 },
  ],
}

function open(onClose = vi.fn(), onFinish = vi.fn()) {
  return renderWithQueries(
    <TrainingMode planId="plan-1" userId="user-1" day={day} onClose={onClose} onFinish={onFinish} />
  )
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const logSet = () => fireEvent.submit(screen.getByPlaceholderText('kg').closest('form')!)
const pass = (seconds: number) => act(async () => void vi.advanceTimersByTime(seconds * 1000))
const bar = () => screen.getByRole('group', { name: en.restTimer.label })
const noBar = () => screen.queryByRole('group', { name: en.restTimer.label })
/** One cue is two tones and one vibration. */
const cues = () => vibrate.mock.calls.length

function setVisible(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  fireEvent(document, new Event('visibilitychange'))
}

// Animations wait for real frames, which fake timers do not hand out reliably.
beforeAll(() => void (MotionGlobalConfig.skipAnimations = true))
afterAll(() => void (MotionGlobalConfig.skipAnimations = false))

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  soundState = 'running'
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  Object.defineProperty(navigator, 'wakeLock', {
    value: { request: requestLock },
    configurable: true,
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'vibrate')
  Reflect.deleteProperty(navigator, 'wakeLock')
})

describe('the end of a rest', () => {
  it('comes after 90 seconds, once, with sound and vibration, and stays on the screen', async () => {
    open()
    logSet()
    expect(bar()).toHaveTextContent('1:30')
    await pass(89)
    expect(bar()).toHaveTextContent('0:01')
    expect(cues()).toBe(0)
    await pass(1.2)
    expect(bar()).toHaveTextContent(en.restTimer.over)
    expect(screen.getByRole('status')).toHaveTextContent('Rest is over. Next: Bench Press, set 2 of 3')
    expect(cues()).toBe(1)
    expect(tones).toHaveBeenCalledTimes(2)
    await pass(120)
    expect(cues()).toBe(1)
    expect(bar()).toBeInTheDocument()

    press(en.restTimer.done)
    await pass(1)
    expect(noBar()).toBeNull()
  })

  it('gives the next rest a cue of its own', async () => {
    open()
    logSet()
    await pass(91)
    logSet()
    expect(bar()).toHaveTextContent('1:30')
    await pass(91)
    expect(cues()).toBe(2)
  })

  it('is silent after a skip', async () => {
    open()
    logSet()
    await pass(89.9)
    press(en.restTimer.skip)
    await pass(200)
    expect(cues()).toBe(0)
  })

  it('is shown but makes no late noise when the phone was asleep', async () => {
    open()
    logSet()
    await pass(10)
    // Timers stand still while the clock goes on.
    vi.setSystemTime(Date.now() + 10 * 60_000)
    setVisible('visible')
    expect(bar()).toHaveTextContent(en.restTimer.over)
    await pass(5)
    expect(cues()).toBe(0)
  })

  it('can be muted, and stays muted the next time', async () => {
    open()
    logSet()
    press(en.restTimer.sound)
    await pass(91)
    expect(tones).not.toHaveBeenCalled()
    expect(bar()).toHaveTextContent(en.restTimer.over)
    cleanup()

    open()
    logSet()
    expect(screen.getByRole('button', { name: en.restTimer.sound })).toHaveAttribute('aria-pressed', 'false')
    await pass(91)
    expect(tones).not.toHaveBeenCalled()
  })

  it('never plays tones the browser would hold back until later', async () => {
    soundState = 'suspended'
    open()
    logSet()
    await pass(91)
    expect(tones).not.toHaveBeenCalled()
    expect(bar()).toHaveTextContent(en.restTimer.over)
  })

  it('gives the sound device back when the screen closes', async () => {
    const view = open()
    press(/^Overhead Press/)
    expect(closeSound).not.toHaveBeenCalled()
    view.unmount()
    expect(closeSound).toHaveBeenCalledTimes(1)
  })

  it('works on a phone without sound, vibration or wake lock', async () => {
    vi.stubGlobal('AudioContext', undefined)
    Reflect.deleteProperty(navigator, 'vibrate')
    Reflect.deleteProperty(navigator, 'wakeLock')
    open()
    logSet()
    await pass(91)
    expect(bar()).toHaveTextContent(en.restTimer.over)
  })
})

describe('the length of a rest', () => {
  it('is remembered for the exercise it was changed on, on this device', async () => {
    open()
    logSet()
    press(en.restTimer.more)
    press(en.restTimer.more)
    expect(bar()).toHaveTextContent('2:00')
    cleanup()
    localStorage.removeItem(Object.keys(localStorage).find((k) => k.includes('rest-running'))!)

    open()
    logSet()
    expect(bar()).toHaveTextContent('2:00')
    press(/^Overhead Press/)
    logSet()
    expect(bar()).toHaveTextContent('1:30')
  })

  it('can go on after the end', async () => {
    open()
    logSet()
    await pass(95)
    press(en.restTimer.more)
    expect(bar()).toHaveTextContent('0:15')
    await pass(16)
    expect(cues()).toBe(2)
  })

  it('ends at once, without a cue, when less is left than is taken off', async () => {
    open()
    logSet()
    await pass(80)
    press(en.restTimer.less)
    await pass(1)
    expect(noBar()).toBeNull()
    await pass(60)
    expect(cues()).toBe(0)
  })
})

describe('what comes next', () => {
  it('is the next set, then the next exercise', () => {
    open()
    logSet()
    expect(bar()).toHaveTextContent('Next: Bench Press, set 2 of 3')
    logSet()
    logSet()
    expect(bar()).toHaveTextContent('Next: Overhead Press, set 1 of 1')
  })
})

describe('leaving the screen', () => {
  it('Minimize keeps the sets and the running rest', async () => {
    const onClose = vi.fn()
    open(onClose)
    logSet()
    await pass(30)
    press('Minimize')
    expect(onClose).toHaveBeenCalledTimes(1)
    cleanup()
    vi.setSystemTime(Date.now() + 20_000)

    open()
    expect(screen.getByText(/70kg × 6 reps/)).toBeInTheDocument()
    expect(bar()).toHaveTextContent('0:40')
    await pass(41)
    expect(cues()).toBe(1)
  })

  it('a rest that ended meanwhile is over without a late cue', async () => {
    open()
    logSet()
    cleanup()
    vi.setSystemTime(Date.now() + 10 * 60_000)
    open()
    await pass(5)
    expect(noBar()).toBeNull()
    expect(cues()).toBe(0)
  })

  it('Discard asks first, and forgets the rest too', () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const onClose = vi.fn()
    open(onClose)
    logSet()
    press('Discard')
    expect(confirm).toHaveBeenCalledWith(en.training.mode.discardConfirm)
    expect(onClose).not.toHaveBeenCalled()
    expect(bar()).toBeInTheDocument()

    confirm.mockReturnValue(true)
    press('Discard')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(Object.keys(localStorage).filter((k) => k.includes('running'))).toEqual([])
  })
})

describe('the screen', () => {
  it('stays awake while training, again after a return, and is let go at the end', async () => {
    const view = open()
    await pass(0)
    expect(requestLock).toHaveBeenCalledTimes(1)
    expect(requestLock).toHaveBeenCalledWith('screen')

    // Hiding the page takes the lock away.
    requestLock.mock.results[0]!.value.then((lock: { released: boolean }) => (lock.released = true))
    await pass(0)
    setVisible('hidden')
    expect(requestLock).toHaveBeenCalledTimes(1)
    setVisible('visible')
    await pass(0)
    expect(requestLock).toHaveBeenCalledTimes(2)

    view.unmount()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('does not mind a refusal', async () => {
    requestLock.mockRejectedValueOnce(new DOMException('low battery', 'NotAllowedError'))
    open()
    await pass(0)
    logSet()
    expect(within(bar()).getByText('1:30')).toBeInTheDocument()
  })
})
