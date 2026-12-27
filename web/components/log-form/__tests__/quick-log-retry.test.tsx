import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse } from '@/app/actions/quickLog'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { en } from '@/lib/i18n/dictionaries/en'
import { rememberFailedRequest, takeFailedRequest } from '@/lib/utils/quick-log-request-id'
import { MealPhotoProvider } from '../meal-photo-context'
import { QuickLogProvider } from '../quick-log-provider'

const { quickLog } = vi.hoisted(() => ({
  quickLog: vi.fn<(text: string, requestId: string) => Promise<QuickLogResponse>>(),
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn() }))

const text = en.logForm.quick
const MINUTE = 60_000

const saved: QuickLogResponse = {
  success: true,
  items: [{ kind: 'food', id: 'f1', name: 'food', calories: 100, protein: 1, carbs: 1, fat: 1 }],
}
const refused: QuickLogResponse = { success: false, error: 'DB_INSERT_FAILED' }
/** The request may have been saved, but its response never arrived. */
const lost = () => Promise.reject(new Error('Failed to fetch'))

/** The request id of each submission so far, in order. */
const sentIds = () => quickLog.mock.calls.map(([, requestId]) => requestId)

/** Both bars, mounted together as they are on the home page. */
function renderBars() {
  const user = userEvent.setup({ delay: null })
  const client = new QueryClient()
  const bars = (userId: string) => (
    <QueryClientProvider client={client}>
      <QuickLogProvider userId={userId}>
        <MealPhotoProvider>
          <HomeLogBar userId={userId} />
        </MealPhotoProvider>
      </QuickLogProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(bars('user-1'))
  const switchUser = (userId: string) => rerender(bars(userId))

  const settle = async (count: number) => {
    await waitFor(() => expect(quickLog).toHaveBeenCalledTimes(count))
    await act(async () => {})
  }

  /** Type an entry into the ⌘K bar, or pick it from that bar's Recent list. */
  const logInFloatingBar = async (entry: string, { fromRecent = false } = {}) => {
    const count = quickLog.mock.calls.length
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await user.keyboard('{Control>}k{/Control}')
    const bar = await screen.findByRole('dialog')
    const input = within(bar).getByRole('textbox')
    if (fromRecent) await user.click(within(bar).getByRole('button', { name: entry }))
    else await user.type(input, entry)
    expect(input).toHaveValue(entry)
    await user.type(input, '{Enter}')
    await settle(count + 1)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }

  const homeInput = () => screen.getByLabelText(text.homeTitle, { selector: 'textarea' })
  const logInHomeBar = async (entry: string) => {
    const count = quickLog.mock.calls.length
    await user.clear(homeInput())
    await user.type(homeInput(), `${entry}{Enter}`)
    await settle(count + 1)
  }

  return {
    user,
    settle,
    switchUser,
    logInFloatingBar,
    homeInput,
    logInHomeBar,
    log: { home: logInHomeBar, floating: logInFloatingBar },
  }
}

/** Keeps a submission in flight until the test saves or loses it. */
function holdResponse() {
  let settle!: { save: () => void; lose: () => void }
  const response = new Promise<QuickLogResponse>((resolve, reject) => {
    settle = { save: () => resolve(saved), lose: () => reject(new Error('Failed to fetch')) }
  })
  quickLog.mockImplementationOnce(() => response)
  return { save: () => act(async () => settle.save()), lose: () => act(async () => settle.lose()) }
}

/** The home bar's Retry. By text, so that one hidden from screen readers still counts. */
const retryButton = () => screen.queryByText(text.retry)

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

// The bars remember failures for the life of the page, so start each test
// after the previous test's failures have expired.
let now = Date.now()
beforeEach(() => {
  quickLog.mockReset().mockResolvedValue(saved)
  vi.setSystemTime((now += 60 * MINUTE))
})
afterEach(() => {
  vi.useRealTimers()
})

const failures = [
  ['its response was lost', lost],
  ['the server reported an error', async () => refused],
] as const

describe('floating Quick Log bar', () => {
  it.each(failures)(
    'retries with the original request id after %s, then starts afresh',
    async (_why, fail) => {
      const { logInFloatingBar } = renderBars()
      quickLog.mockImplementationOnce(fail)

      await logInFloatingBar('two eggs')
      await logInFloatingBar('two eggs', { fromRecent: true })
      await logInFloatingBar('two eggs', { fromRecent: true })

      const [failed, retry, secondHelping] = sentIds()
      expect(retry).toBe(failed)
      expect(secondHelping).not.toBe(failed)
    }
  )

  it('keeps reusing the id while retries keep failing', async () => {
    const { logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost).mockImplementationOnce(lost)

    await logInFloatingBar('two eggs')
    await logInFloatingBar('two eggs')
    await logInFloatingBar('two eggs')

    expect(new Set(sentIds()).size).toBe(1)
  })

  it('remembers every failed entry, not only the last one', async () => {
    const { logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost).mockImplementationOnce(lost)

    await logInFloatingBar('two eggs')
    await logInFloatingBar('rice bowl')
    await logInFloatingBar('black coffee')
    await logInFloatingBar('two eggs', { fromRecent: true })
    await logInFloatingBar('rice bowl', { fromRecent: true })

    const [eggs, rice, coffee, eggsRetry, riceRetry] = sentIds()
    expect(new Set([eggs, rice, coffee]).size).toBe(3)
    expect(eggsRetry).toBe(eggs)
    expect(riceRetry).toBe(rice)
  })

  it('gives the same text a new id while the first one is still being logged', async () => {
    const { logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(() => new Promise(() => {}))

    await logInFloatingBar('two eggs')
    await logInFloatingBar('two eggs')

    const [first, second] = sentIds()
    expect(second).not.toBe(first)
  })
})

describe('home Quick Log bar', () => {
  it.each(failures)(
    'reuses the request id for Retry after %s, then starts afresh',
    async (_why, fail) => {
      const { user, settle, logInHomeBar } = renderBars()
      quickLog.mockImplementationOnce(fail)

      await logInHomeBar('two eggs')
      // Retry is always a retry, however long it has been on screen.
      vi.setSystemTime((now += 30 * MINUTE))
      await user.click(screen.getByRole('button', { name: text.retry }))
      await settle(2)
      await logInHomeBar('two eggs')

      const [failed, retry, secondHelping] = sentIds()
      expect(retry).toBe(failed)
      expect(secondHelping).not.toBe(failed)
    }
  )

  it('reuses the right id when two entries fail and the first is back in the input', async () => {
    const { user, settle, homeInput, logInHomeBar } = renderBars()
    const eggsResponse = holdResponse()
    const riceResponse = holdResponse()

    await logInHomeBar('two eggs')
    await logInHomeBar('rice bowl')
    await eggsResponse.lose()
    await riceResponse.lose()
    expect(homeInput()).toHaveValue('two eggs')
    await user.type(homeInput(), '{Enter}')
    await settle(3)

    const [eggs, , eggsRetry] = sentIds()
    expect(eggsRetry).toBe(eggs)
  })
})

describe('retries across both bars', () => {
  const directions = [
    ['home', 'floating'],
    ['floating', 'home'],
  ] as const

  it.each(directions)(
    'a failure in the %s bar, retried from the %s bar, is over: the same text is then a new meal',
    async (first, second) => {
      const { log } = renderBars()
      quickLog.mockImplementationOnce(lost)

      await log[first]('two eggs')
      await log[second]('two eggs')
      await log[first]('two eggs')
      await log[second]('two eggs')

      const [failed, retry, newMeal, anotherMeal] = sentIds()
      expect(retry).toBe(failed)
      expect(new Set([failed, newMeal, anotherMeal]).size).toBe(3)
    }
  )

  it.each([...directions, ['home', 'home'], ['floating', 'floating']] as const)(
    'the same text counts as a retry for 10 minutes (failed in the %s bar, sent in the %s bar)',
    async (first, second) => {
      const { log } = renderBars()
      quickLog.mockImplementationOnce(lost).mockImplementationOnce(lost)

      await log[first]('two eggs')
      vi.setSystemTime((now += 9 * MINUTE))
      await log[second]('two eggs')
      vi.setSystemTime((now += 10 * MINUTE))
      await log[second]('two eggs')

      const [failed, soonAfter, later] = sentIds()
      expect(soonAfter).toBe(failed)
      expect(later).not.toBe(failed)
    }
  )

  it('clears the Retry button and the leftover text once the other bar gets the entry through', async () => {
    const { homeInput, logInHomeBar, logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost)

    await logInHomeBar('two eggs')
    expect(retryButton()).toBeInTheDocument()
    expect(homeInput()).toHaveValue('two eggs')
    await logInFloatingBar('two eggs')

    expect(retryButton()).not.toBeInTheDocument()
    expect(homeInput()).toHaveValue('')
  })

  it('leaves the other failed entry alone when one of two gets through', async () => {
    const { user, settle, homeInput, logInHomeBar, logInFloatingBar } = renderBars()
    const eggsResponse = holdResponse()
    const riceResponse = holdResponse()

    await logInHomeBar('two eggs')
    await logInHomeBar('rice bowl')
    await eggsResponse.lose() // back in the input
    await riceResponse.lose() // offered as Retry
    await logInFloatingBar('rice bowl')
    expect(retryButton()).not.toBeInTheDocument()
    expect(homeInput()).toHaveValue('two eggs')
    await user.type(homeInput(), '{Enter}')
    await settle(4)

    const [eggs, rice, riceRetry, eggsRetry] = sentIds()
    expect(riceRetry).toBe(rice)
    expect(eggsRetry).toBe(eggs)
  })

  it('keeps leftover text that was edited since', async () => {
    const { user, homeInput, logInHomeBar, logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost)

    await logInHomeBar('two eggs')
    await user.type(homeInput(), ' and toast')
    await logInFloatingBar('two eggs')

    expect(homeInput()).toHaveValue('two eggs and toast')
  })

  it('offers Retry again, with the same id, when the other bar fails too', async () => {
    const { user, settle, logInHomeBar, logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost)

    await logInHomeBar('two eggs')
    const secondResponse = holdResponse()
    await logInFloatingBar('two eggs')
    expect(retryButton()).not.toBeInTheDocument() // it is being sent right now
    await secondResponse.lose()
    vi.setSystemTime((now += 30 * MINUTE)) // an explicit Retry has no time limit
    await user.click(await screen.findByRole('button', { name: text.retry }))
    await settle(3)

    expect(new Set(sentIds()).size).toBe(1)
  })

  it.each(['home', 'floating'] as const)(
    'keeps two identical entries sent at once apart when only the one from the %s bar fails',
    async (failing) => {
      const { log } = renderBars()
      const response = { home: holdResponse(), floating: holdResponse() }

      await log.home('two eggs')
      await log.floating('two eggs')
      await response[failing].lose()
      await response[failing === 'home' ? 'floating' : 'home'].save()
      await log.home('two eggs')
      await log.floating('two eggs')

      const [home, floating, retry, newMeal] = sentIds()
      expect(floating).not.toBe(home)
      expect(retry).toBe({ home, floating }[failing])
      expect([home, floating]).not.toContain(newMeal)
    }
  )

  it('retries two identical entries once each when both fail', async () => {
    const { log } = renderBars()
    const responses = [holdResponse(), holdResponse()]

    await log.home('two eggs')
    await log.floating('two eggs')
    for (const response of responses) await response.lose()
    await log.floating('two eggs')
    await log.floating('two eggs')
    await log.home('two eggs')

    const [home, floating, retry, otherRetry, newMeal] = sentIds()
    expect(new Set([retry, otherRetry])).toEqual(new Set([home, floating]))
    expect([home, floating]).not.toContain(newMeal)
  })

  it('Retry keeps words that were typed since and not sent', async () => {
    const { user, settle, homeInput, log } = renderBars()
    const response = holdResponse()
    await log.home('two eggs')
    await user.type(homeInput(), 'black coffee')
    await response.lose()
    quickLog.mockResolvedValueOnce(saved)
    await user.click(retryButton()!)
    await settle(2)
    expect(quickLog.mock.calls[1]![0]).toBe('two eggs')
    expect(homeInput()).toHaveValue('black coffee')
  })

  it('sends dictated words once, also when the last ones are heard after sending', async () => {
    class Recognition {
      onresult: ((event: unknown) => void) | null = null
      onend: (() => void) | null = null
      start = vi.fn(() => { heard = this })
      stop = vi.fn()
      abort = vi.fn()
    }
    let heard: Recognition | undefined
    const say = (words: string, isFinal: boolean) =>
      act(() => heard!.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: words }], { isFinal })] }))
    vi.stubGlobal('webkitSpeechRecognition', Recognition)
    const { user, settle, homeInput } = renderBars()
    quickLog.mockResolvedValue(saved)

    await user.click(screen.getByRole('button', { name: text.micStart }))
    say('two eggs', false)
    await user.type(homeInput(), '{Enter}')
    await settle(1)
    say('two eggs', true)
    expect(heard!.abort).toHaveBeenCalled()
    expect(homeInput()).toHaveValue('')
    vi.unstubAllGlobals()
  })

  it('gives a failed request to an explicit Retry only once, and only to its own user', () => {
    rememberFailedRequest('user-1', 'two eggs', 'request-1')

    expect(takeFailedRequest('user-2', 'request-1')).toBeUndefined()
    expect(takeFailedRequest('user-1', 'request-1')).toBe('request-1')
    expect(takeFailedRequest('user-1', 'request-1')).toBeUndefined()
  })

  it("never applies one user's failed entries to another user", async () => {
    const { switchUser, homeInput, log } = renderBars()
    quickLog.mockImplementationOnce(lost).mockImplementationOnce(lost)

    await log.floating('rice bowl')
    await log.home('two eggs')
    expect(retryButton()).toBeInTheDocument()

    switchUser('user-2')
    expect(retryButton()).not.toBeInTheDocument()
    expect(homeInput()).toHaveValue('')
    await log.home('rice bowl')
    await log.floating('two eggs')

    switchUser('user-1')
    await log.home('rice bowl')
    await log.floating('two eggs')

    const [rice, eggs, otherRice, otherEggs, riceRetry, eggsRetry] = sentIds()
    expect(new Set([rice, eggs, otherRice, otherEggs]).size).toBe(4)
    expect(riceRetry).toBe(rice)
    expect(eggsRetry).toBe(eggs)
  })

  it('keeps a failure that arrives after an account switch with the user who sent it', async () => {
    const { switchUser, homeInput, log } = renderBars()
    const response = holdResponse()

    await log.home('two eggs')
    switchUser('user-2')
    await response.lose()
    expect(retryButton()).not.toBeInTheDocument()
    expect(homeInput()).toHaveValue('')
    await log.home('two eggs')
    switchUser('user-1')
    await log.home('two eggs')

    const [first, otherUser, retry] = sentIds()
    expect(otherUser).not.toBe(first)
    expect(retry).toBe(first)
  })
})
