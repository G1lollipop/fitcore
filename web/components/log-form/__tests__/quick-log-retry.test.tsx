import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse } from '@/app/actions/quickLog'
import { HomeLogBar } from '@/components/dashboard/home-log-bar'
import { en } from '@/lib/i18n/dictionaries/en'
import { MealPhotoProvider } from '../meal-photo-context'
import { QuickLogProvider } from '../quick-log-provider'

const { quickLog } = vi.hoisted(() => ({
  quickLog: vi.fn<(text: string, requestId: string) => Promise<QuickLogResponse>>(),
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))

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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuickLogProvider userId="user-1">
        <MealPhotoProvider>
          <HomeLogBar userId="user-1" />
        </MealPhotoProvider>
      </QuickLogProvider>
    </QueryClientProvider>
  )

  const settle = async (count: number) => {
    await waitFor(() => expect(quickLog).toHaveBeenCalledTimes(count))
    await act(async () => {})
  }

  /** Type an entry into the ⌘K bar, or pick it from that bar's Recent list. */
  const logInFloatingBar = async (entry: string, { fromRecent = false } = {}) => {
    const count = quickLog.mock.calls.length
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await user.keyboard('{Control>}k{/Control}')
    const bar = await screen.findByRole('dialog')
    const input = within(bar).getByRole('textbox')
    if (fromRecent) await user.click(within(bar).getByRole('button', { name: entry }))
    else await user.type(input, entry)
    expect(input).toHaveValue(entry)
    await user.type(input, '{Enter}')
    await settle(count + 1)
  }

  const homeInput = () => screen.getByLabelText(text.homeTitle, { selector: 'input' })
  const logInHomeBar = async (entry: string) => {
    const count = quickLog.mock.calls.length
    await user.clear(homeInput())
    await user.type(homeInput(), `${entry}{Enter}`)
    await settle(count + 1)
  }

  return { user, settle, logInFloatingBar, homeInput, logInHomeBar }
}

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

describe('floating Quick Log bar', () => {
  it.each([
    ['its response was lost', lost],
    ['the server reported an error', async () => refused],
  ])('retries with the original request id after %s, then starts afresh', async (_why, fail) => {
    const { logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(fail)

    await logInFloatingBar('two eggs')
    await logInFloatingBar('two eggs', { fromRecent: true })
    await logInFloatingBar('two eggs', { fromRecent: true })

    const [failed, retry, secondHelping] = sentIds()
    expect(retry).toBe(failed)
    expect(secondHelping).not.toBe(failed)
  })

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

  it('treats the same text as a new entry once the failure is 10 minutes old', async () => {
    const { logInFloatingBar } = renderBars()
    quickLog.mockImplementationOnce(lost).mockImplementationOnce(lost)

    await logInFloatingBar('two eggs')
    vi.setSystemTime((now += 9 * MINUTE))
    await logInFloatingBar('two eggs')
    vi.setSystemTime((now += 10 * MINUTE))
    await logInFloatingBar('two eggs')

    const [failed, soonAfter, later] = sentIds()
    expect(soonAfter).toBe(failed)
    expect(later).not.toBe(failed)
  })
})

describe('home Quick Log bar', () => {
  it('reuses the request id for the Retry button, then starts afresh', async () => {
    const { user, settle, logInHomeBar } = renderBars()
    quickLog.mockImplementationOnce(lost)

    await logInHomeBar('two eggs')
    // Retry is always a retry, however long it has been on screen.
    vi.setSystemTime((now += 30 * MINUTE))
    await user.click(screen.getByRole('button', { name: text.retry }))
    await settle(2)
    await logInHomeBar('two eggs')

    const [failed, retry, secondHelping] = sentIds()
    expect(retry).toBe(failed)
    expect(secondHelping).not.toBe(failed)
  })

  it('reuses the right id when two entries fail and the first is back in the input', async () => {
    const { user, settle, homeInput, logInHomeBar } = renderBars()
    const failures: (() => void)[] = []
    const failLater = () =>
      new Promise<never>((_, reject) => failures.push(() => reject(new Error('Failed to fetch'))))
    quickLog.mockImplementationOnce(failLater).mockImplementationOnce(failLater)

    await logInHomeBar('two eggs')
    await logInHomeBar('rice bowl')
    for (const fail of failures) await act(async () => fail())
    expect(homeInput()).toHaveValue('two eggs')
    await user.type(homeInput(), '{Enter}')
    await settle(3)

    const [eggs, , eggsRetry] = sentIds()
    expect(eggsRetry).toBe(eggs)
  })

  it('recognises a retry of an entry that failed in the floating bar', async () => {
    const { logInFloatingBar, logInHomeBar } = renderBars()
    quickLog.mockImplementationOnce(lost)

    await logInFloatingBar('two eggs')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await logInHomeBar('two eggs')

    const [failed, retry] = sentIds()
    expect(retry).toBe(failed)
  })
})
