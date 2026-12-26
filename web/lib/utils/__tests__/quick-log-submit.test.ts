import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickLogResponse, QuickLogResult } from '@/app/actions/quickLog'
import { en } from '@/lib/i18n/dictionaries/en'
import { quickLogItemsToRows } from '@/lib/queries/quick-log-rows'
import { takeFailedRequest } from '../quick-log-request-id'
import {
  sendQuickLog,
  startQuickLogAttempt,
  summarizeQuickLogItems,
  trackQuickLogSignedOut,
} from '../quick-log-submit'

const mocks = vi.hoisted(() => ({
  quickLog: vi.fn<(text: string, requestId: string) => Promise<QuickLogResponse>>(),
  trackLoggingEvent: vi.fn(),
  elapsedLoggingMs: vi.fn(() => 42),
}))

vi.mock('@/app/actions/quickLog', () => ({ quickLog: mocks.quickLog }))
vi.mock('@/lib/analytics/logging-events', () => ({
  trackLoggingEvent: mocks.trackLoggingEvent,
  elapsedLoggingMs: mocks.elapsedLoggingMs,
}))

const sampleItems: QuickLogResult[] = [
  { kind: 'food', id: 'f1', name: 'rice', calories: 200, protein: 4, carbs: 45, fat: 0 },
  { kind: 'food', id: 'f2', name: 'egg', calories: 70, protein: 6, carbs: 0, fat: 5 },
  { kind: 'workout', id: 'w1', name: 'Walk', sets: null, durationMinutes: 25, caloriesBurned: 110 },
]

beforeEach(() => {
  mocks.quickLog.mockReset()
  mocks.trackLoggingEvent.mockReset()
  mocks.elapsedLoggingMs.mockClear()
})

describe('quickLogItemsToRows', () => {
  it('splits food and workout results into cache rows, a millisecond apart in the typed order', () => {
    const ts = '2026-07-15T18:00:00.000Z'
    const { foods, workouts } = quickLogItemsToRows(sampleItems, ts)
    expect(foods).toEqual([
      { id: 'f1', food_name: 'rice', calories: 200, protein: 4, carbs: 45, fat: 0, logged_at: ts },
      { id: 'f2', food_name: 'egg', calories: 70, protein: 6, carbs: 0, fat: 5, logged_at: '2026-07-15T18:00:00.001Z' },
    ])
    expect(workouts).toEqual([
      {
        id: 'w1',
        workout_name: 'Walk',
        sets: null,
        duration_minutes: 25,
        calories_burned: 110,
        logged_at: '2026-07-15T18:00:00.002Z',
      },
    ])
  })
})

describe('summarizeQuickLogItems', () => {
  it('formats food, workout, and mixed summaries without a Logged prefix', () => {
    expect(summarizeQuickLogItems([sampleItems[0], sampleItems[1]], en)).toBe('2 foods (+270 kcal)')
    expect(summarizeQuickLogItems([sampleItems[2]], en)).toBe('1 workout (−110 kcal)')
    expect(summarizeQuickLogItems(sampleItems, en)).toBe(
      '2 foods (+270 kcal) · 1 workout (−110 kcal)'
    )
    expect(summarizeQuickLogItems([], en)).toBe('')
  })
})

describe('sendQuickLog', () => {
  it('tracks attempt and signed-out failure safely', () => {
    const startedAt = startQuickLogAttempt('home_log_bar')
    expect(typeof startedAt).toBe('number')
    trackQuickLogSignedOut('home_log_bar', startedAt)
    expect(mocks.trackLoggingEvent.mock.calls).toEqual([
      ['FitCore Logging Attempt', { source: 'text', entry_point: 'home_log_bar' }],
      [
        'FitCore Logging Failed',
        {
          source: 'text',
          entry_point: 'home_log_bar',
          failure_reason: 'authentication_required',
          elapsed_ms: 42,
        },
      ],
    ])
  })

  it('returns saved without remembering the request id even if completion telemetry throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.quickLog.mockResolvedValueOnce({ success: true, items: sampleItems })
    mocks.trackLoggingEvent.mockImplementationOnce(() => {
      throw new Error('analytics exploded')
    })

    const outcome = await sendQuickLog({
      userId: 'u1',
      text: 'rice and egg',
      requestId: 'req-saved-1',
      entryPoint: 'home_log_bar',
      startedAt: 0,
    })

    expect(outcome).toEqual({ kind: 'saved', items: sampleItems })
    expect(takeFailedRequest('u1', 'req-saved-1')).toBeUndefined()
    errSpy.mockRestore()
  })

  it('returns nothingToLog without remembering the request id', async () => {
    mocks.quickLog.mockResolvedValueOnce({ success: true, items: [], nothingToLog: true })

    const outcome = await sendQuickLog({
      userId: 'u1',
      text: 'how much protein?',
      requestId: 'req-noop-1',
      entryPoint: 'floating_quick_log',
      startedAt: 0,
    })

    expect(outcome).toEqual({ kind: 'nothingToLog' })
    expect(takeFailedRequest('u1', 'req-noop-1')).toBeUndefined()
    expect(mocks.trackLoggingEvent).toHaveBeenCalledTimes(1)
    expect(mocks.trackLoggingEvent).toHaveBeenCalledWith('FitCore Logging Nothing To Log', {
      source: 'text',
      entry_point: 'floating_quick_log',
      elapsed_ms: 42,
    })
  })

  it('remembers request id on explicit server refusal and transport loss', async () => {
    mocks.quickLog.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const refused = await sendQuickLog({
      userId: 'u1',
      text: 'oats',
      requestId: 'req-refused-1',
      entryPoint: 'home_log_bar',
      startedAt: 0,
    })
    expect(refused).toEqual({ kind: 'refused', error: 'DB_INSERT_FAILED' })
    expect(takeFailedRequest('u1', 'req-refused-1')).toBe('req-refused-1')

    mocks.quickLog.mockRejectedValueOnce(new Error('network lost'))
    const lost = await sendQuickLog({
      userId: 'u1',
      text: 'toast',
      requestId: 'req-lost-1',
      entryPoint: 'floating_quick_log',
      startedAt: 0,
    })
    expect(lost).toEqual({ kind: 'lost', error: 'UNEXPECTED_ANSWER' })
    expect(takeFailedRequest('u1', 'req-lost-1')).toBe('req-lost-1')

    mocks.quickLog.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const offline = await sendQuickLog({
      userId: 'u1',
      text: 'jam',
      requestId: 'req-lost-2',
      entryPoint: 'home_log_bar',
      startedAt: 0,
    })
    expect(offline).toEqual({ kind: 'lost', error: 'NO_ANSWER' })
  })
})
