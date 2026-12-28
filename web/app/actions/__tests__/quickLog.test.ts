import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  completion: vi.fn(),
  rpc: vi.fn(),
  auth: vi.fn(),
  charge: vi.fn(),
  refund: vi.fn(),
}))
vi.mock('@/lib/ai/models/openai-compatible-client', () => ({
  openai: { chat: { completions: { create: mocks.completion } } },
}))
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.auth }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({ chargeGuestAiCredit: mocks.charge, refundGuestAiCredit: mocks.refund }))

import { quickLog } from '../quickLog'
import { en } from '@/lib/i18n/dictionaries/en'
import { QUICK_LOG_MAX_CHARS } from '@/lib/validation/schemas'

const requestId = '8f6fdf1b-47ac-479c-b494-aef4429ba457'
const food = { kind: 'food', food_name: 'a turkey sandwich', calories: 350, protein: 25, carbs: 35, fat: 12 }
const workout = { kind: 'workout', workout_name: 'Walking', duration_minutes: 30, calories_burned: 120 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, userId: 'test-user' })
  mocks.charge.mockResolvedValue(null)
  mocks.rpc.mockImplementation(async (name, args) =>
    name === 'get_quick_log_result' ? { data: null, error: null } : { data: { items: args.p_items }, error: null }
  )
})

function split(items: unknown[]) {
  mocks.completion.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ items }) } }] })
}

describe('unified quick logging', () => {
  it('saves the Gemini nutrition for food and commits food and workout together', async () => {
    split([food, workout])
    const result = await quickLog('I ate a turkey sandwich and walked for 30 minutes', requestId)
    expect(result.success).toBe(true)
    // The browser stores the rows under the same day and time as the database.
    const [{ date, logged_at }] = mocks.rpc.mock.calls.at(-1)![1].p_food_rows
    expect(result).toMatchObject({ stamp: { date, loggedAt: logged_at } })
    // One Gemini request covers the split and the nutrition.
    expect(mocks.completion).toHaveBeenCalledTimes(1)
    expect(mocks.rpc).toHaveBeenCalledWith(
      'commit_quick_log',
      expect.objectContaining({
        p_request_id: requestId,
        p_food_rows: [expect.objectContaining({ calories: 350, protein: 25 })],
        p_workout_rows: [expect.objectContaining({ workout_name: 'Walking', duration_minutes: 30 })],
        p_items: [
          expect.objectContaining({ kind: 'food', nutritionSource: 'gemini' }),
          expect.objectContaining({ kind: 'workout' }),
        ],
      })
    )
  })

  it('splits the input with the third model when the first returns 429 and the second returns 503', async () => {
    const reply = { choices: [{ message: { content: JSON.stringify({ items: [food, workout] }) } }] }
    mocks.completion
      .mockRejectedValueOnce(Object.assign(new Error('429 Too Many Requests'), { status: 429 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 high demand'), { status: 503 }))
      .mockResolvedValueOnce(reply)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = await quickLog('I ate a turkey sandwich and walked for 30 minutes', requestId)

    expect(result.success).toBe(true)
    // Same JSON-mode request to every model; only the model differs.
    const requests = mocks.completion.mock.calls.map(([params]) => params)
    expect(requests.map((params) => params.model)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ])
    // The SDK's own retries are off, so a failing model is left at once.
    for (const [, options] of mocks.completion.mock.calls) expect(options.maxRetries).toBe(0)
    for (const params of requests) {
      expect(params.response_format).toEqual({ type: 'json_object' })
      expect(params.messages).toEqual(requests[0].messages)
    }
    // The fallback model's structured reply is what gets logged, macros included.
    expect(mocks.rpc).toHaveBeenCalledWith(
      'commit_quick_log',
      expect.objectContaining({
        p_food_rows: [expect.objectContaining({ calories: 350, protein: 25 })],
        p_workout_rows: [expect.objectContaining({ workout_name: 'Walking' })],
      })
    )
    warn.mockRestore()
  })

  it('does not try another model when the request itself is rejected', async () => {
    mocks.completion.mockRejectedValue(Object.assign(new Error('400 Invalid argument'), { status: 400 }))

    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_PARSE_FAILED' })
    expect(mocks.completion).toHaveBeenCalledTimes(1)
    expect(mocks.completion.mock.calls[0][0].model).toBe('gemini-3.5-flash-lite')
  })

  it('returns AI_UNAVAILABLE, not the provider text, when no model can answer', async () => {
    // Seen live: every model out of quota or overloaded. The raw error used to
    // reach the screen as "503 status code (no body)".
    mocks.completion
      .mockRejectedValueOnce(Object.assign(new Error('429 status code (no body)'), { status: 429 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
      // The last resort and its one retry.
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('503 status code (no body)'), { status: 503 }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_UNAVAILABLE' })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
  })

  it('logs a workout on its own', async () => {
    split([workout])
    expect((await quickLog('I walked for 30 minutes', requestId)).success).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({ p_food_rows: [] }))
  })

  it('saves nothing, not even the workout, when Gemini gave no usable nutrition for a food', async () => {
    split([{ kind: 'food', food_name: 'unidentified meal' }, workout])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await quickLog('an unidentified meal and walking', requestId)).toEqual({
      success: false,
      error: 'AI_PARSE_FAILED',
    })
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['get_quick_log_result', 'get_quick_log_result'])
  })

  it('saves nothing when Gemini gave a workout impossible numbers, and says which part was wrong', async () => {
    split([food, { ...workout, calories_burned: -120 }])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await quickLog('sandwich and walking', requestId)).toEqual({
      success: false,
      error: 'AI_WORKOUT_IMPLAUSIBLE',
    })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
  })

  it('refuses text over the limit before doing anything with it, and sends text at the limit whole', async () => {
    expect(await quickLog('x'.repeat(1001), requestId)).toEqual({ success: false, error: 'QUICK_LOG_TOO_LONG' })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()

    split([food])
    const longest = 'x'.repeat(1000)
    expect((await quickLog(` ${longest} `, requestId)).success).toBe(true)
    expect(mocks.completion.mock.calls[0]![0].messages[1].content).toBe(longest)
  })

  it('has a message for each of its own refusals', () => {
    for (const code of ['AI_WORKOUT_IMPLAUSIBLE', 'QUICK_LOG_TOO_LONG']) expect(en.errors[code]).toBeTruthy()
    expect(en.errors.QUICK_LOG_TOO_LONG).toContain(QUICK_LOG_MAX_CHARS.toLocaleString('en-US'))
  })

  it('recovers a committed retry without calling Gemini', async () => {
    const saved = {
      items: [{ kind: 'food', id: 'saved-id', name: 'sandwich', calories: 350, protein: 25, carbs: 35, fat: 12 }],
    }
    mocks.rpc.mockResolvedValue({ data: saved, error: null })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: true, ...saved })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('preserves failure when the atomic save fails', async () => {
    split([food, workout])
    mocks.rpc.mockImplementation(async (name) => ({
      data: null,
      error: name === 'commit_quick_log' ? { message: 'transaction failed' } : null,
    }))
    expect(await quickLog('sandwich and walking', requestId)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
  })

  it('answers "nothing to log" for an empty list, without writing or touching totals', async () => {
    split([])
    expect(await quickLog('is creatine safe to take every day?', requestId)).toEqual({
      success: true,
      nothingToLog: true,
      items: [],
    })
    // Only the two idempotency lookups ran: no commit_quick_log, no request record.
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['get_quick_log_result', 'get_quick_log_result'])
  })

  it('still reports an unusable reply as an error, not as nothing to log', async () => {
    mocks.completion.mockResolvedValue({ choices: [{ message: { content: 'Sorry, no JSON.' } }] })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_PARSE_EMPTY' })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
  })

  it('returns a result committed meanwhile under the same request id instead of "nothing to log"', async () => {
    split([])
    const saved = {
      items: [{ kind: 'food', id: 'saved-id', name: 'two eggs', calories: 143, protein: 13, carbs: 1, fat: 10 }],
    }
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null }) // before parsing: nothing yet
      .mockResolvedValueOnce({ data: saved, error: null }) // the other request committed
    expect(await quickLog('two eggs', requestId)).toEqual({ success: true, ...saved })
  })

  it("leaves the day and time open when another delivery's rows were stored first", async () => {
    split([food])
    const saved = {
      items: [{ kind: 'food', id: 'saved-id', name: 'sandwich', calories: 350, protein: 25, carbs: 35, fat: 12 }],
    }
    mocks.rpc.mockImplementation(async (name) => ({ data: name === 'commit_quick_log' ? saved : null, error: null }))
    expect(await quickLog('sandwich', requestId)).toEqual({ success: true, ...saved })
  })

  it('commits only the logged part of a mixed input', async () => {
    split([{ kind: 'food', food_name: 'two eggs', calories: 150, protein: 12, carbs: 2, fat: 11 }])
    const result = await quickLog('I ate two eggs. Is creatine safe?', requestId)
    expect(result.success && !result.nothingToLog && result.items.map((i) => i.name)).toEqual(['Two eggs'])
    expect(mocks.rpc).toHaveBeenCalledWith(
      'commit_quick_log',
      expect.objectContaining({
        p_food_rows: [expect.objectContaining({ food_name: 'Two eggs' })],
        p_workout_rows: [],
      })
    )
  })

  describe('for a day and time chosen in Record', () => {
    const when = { date: '2026-03-08', time: '19:45' }

    it('stores food and workouts on that day at that time, even if the sentence names another', async () => {
      split([food, workout])
      const result = await quickLog('yesterday I had a turkey sandwich and walked', requestId, when)
      const inMinute = expect.stringContaining('2026-03-09T00:45:') // 7:45 pm CDT, already the 9th in UTC
      expect(result).toMatchObject({
        success: true,
        stamp: { date: '2026-03-08', loggedAt: inMinute },
      })
      expect(mocks.completion).toHaveBeenCalledTimes(1)
      const saved = mocks.rpc.mock.calls.at(-1)![1]
      expect(saved.p_date).toBe('2026-03-08')
      for (const row of [...saved.p_food_rows, ...saved.p_workout_rows]) {
        expect(row).toMatchObject({ date: '2026-03-08', logged_at: inMinute, user_id: 'test-user' })
      }
    })

    it.each([
      ['a day still to come', { date: '2999-01-01', time: '12:00' }, 'LOG_TIME_FUTURE'],
      ['a day that does not exist', { date: '2026-02-30', time: '12:00' }, 'LOG_TIME_INVALID'],
      ['a time that does not exist', { date: '2026-03-08', time: '24:00' }, 'LOG_TIME_INVALID'],
    ])('refuses %s before the AI is asked, and never uses today instead', async (_what, bad, error) => {
      expect(await quickLog('sandwich', requestId, bad)).toEqual({ success: false, error })
      expect(mocks.completion).not.toHaveBeenCalled()
      expect(mocks.rpc).not.toHaveBeenCalled()
    })

    it('counts a retry with another time as the same entry, and one for another day as another', async () => {
      split([food])
      const hashFor = async (chosen?: typeof when) => {
        await quickLog('sandwich', requestId, chosen)
        return mocks.rpc.mock.calls.at(-1)![1].p_request_hash
      }
      const first = await hashFor(when)
      expect(await hashFor({ ...when, time: '08:00' })).toBe(first)
      expect(await hashFor({ ...when, date: '2026-03-07' })).not.toBe(first)
      expect(await hashFor()).not.toBe(first)
    })
  })

  it('does not parse or write when the user is unauthenticated', async () => {
    mocks.auth.mockResolvedValue({ ok: false, result: { success: false, error: 'UNAUTHORIZED' } })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'UNAUTHORIZED' })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})

describe("a guest's AI actions", () => {
  const status = (code: number) => Object.assign(new Error(`${code}`), { status: code })
  beforeEach(() => {
    mocks.auth.mockResolvedValue({ ok: true, userId: 'guest-1', isGuest: true })
    for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  })

  it('pay for one entry once, and not for one that is stored already', async () => {
    split([food])
    expect((await quickLog('sandwich', requestId)).success).toBe(true)
    expect(mocks.charge.mock.calls).toEqual([['guest-1', true]])
    mocks.rpc.mockResolvedValue({ data: { items: [food] }, error: null })
    expect((await quickLog('sandwich', requestId)).success).toBe(true)
    expect(mocks.charge).toHaveBeenCalledTimes(1)
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('are used up: nothing is asked or stored', async () => {
    mocks.charge.mockResolvedValue('DEMO_LIMIT_REACHED')
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'DEMO_LIMIT_REACHED' })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['get_quick_log_result'])
  })

  it('come back when no model answered, and not after an answer that cannot be used', async () => {
    mocks.completion.mockRejectedValue(status(503))
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_UNAVAILABLE' })
    expect(mocks.refund.mock.calls).toEqual([['guest-1', true]])
    split([{ ...food, calories: -1 }])
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_PARSE_FAILED' })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })
})
