import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  completion: vi.fn(), nutrition: vi.fn(), rpc: vi.fn(), auth: vi.fn(), revalidate: vi.fn(),
}))
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: { chat: { completions: { create: mocks.completion } } } }))
vi.mock('@/lib/ai/nutrition-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/nutrition-client')>()),
  fetchNutritionApi: mocks.nutrition,
}))
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.auth }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }))

import { quickLog } from '../quickLog'
import { UnknownNutritionEstimateError } from '@/lib/ai/nutrition-client'

const requestId = '8f6fdf1b-47ac-479c-b494-aef4429ba457'
const food = { kind: 'food', food_name: 'a turkey sandwich', calories: 999 }
const workout = { kind: 'workout', workout_name: 'Walking', duration_minutes: 30, calories_burned: 120 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, userId: 'test-user' })
  mocks.nutrition.mockResolvedValue({ calories: 350, protein: 25, carbs: 35, fat: 12 })
  mocks.rpc.mockImplementation(async (name, args) => name === 'get_quick_log_result'
    ? { data: null, error: null }
    : { data: { items: args.p_items }, error: null })
})

function split(items: unknown[]) {
  mocks.completion.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ items }) } }] })
}

describe('unified quick logging', () => {
  it('uses Qwen nutrition for food and commits food and workout together', async () => {
    split([food, workout])
    const result = await quickLog('I ate a turkey sandwich and walked for 30 minutes', requestId)
    expect(result.success).toBe(true)
    expect(mocks.nutrition).toHaveBeenCalledWith('a turkey sandwich')
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({
      p_request_id: requestId,
      p_food_rows: [expect.objectContaining({ calories: 350, protein: 25 })],
      p_workout_rows: [expect.objectContaining({ workout_name: 'Walking', duration_minutes: 30 })],
      p_items: [expect.objectContaining({ kind: 'food' }), expect.objectContaining({ kind: 'workout' })],
    }))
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
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
    ])
    // The SDK's own retries are off, so a failing model is left at once.
    for (const [, options] of mocks.completion.mock.calls) expect(options.maxRetries).toBe(0)
    for (const params of requests) {
      expect(params.response_format).toEqual({ type: 'json_object' })
      expect(params.messages).toEqual(requests[0].messages)
    }
    // The fallback model's structured reply is what gets logged; food macros
    // still come from the Modal nutrition service, not from Gemini.
    expect(mocks.nutrition).toHaveBeenCalledWith('a turkey sandwich')
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({
      p_food_rows: [expect.objectContaining({ calories: 350, protein: 25 })],
      p_workout_rows: [expect.objectContaining({ workout_name: 'Walking' })],
    }))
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
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_UNAVAILABLE' })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
  })

  it('keeps workout-only logging independent of the nutrition service', async () => {
    split([workout])
    expect((await quickLog('I walked for 30 minutes', requestId)).success).toBe(true)
    expect(mocks.nutrition).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({ p_food_rows: [] }))
  })

  it('does not save the workout if food nutrition parsing fails', async () => {
    split([food, workout])
    mocks.nutrition.mockRejectedValue(new Error('Modal API returned 503'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await quickLog('sandwich and walking', requestId)).toEqual({ success: false, error: 'AI_UNAVAILABLE' })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
    expect(mocks.revalidate).not.toHaveBeenCalled()
  })

  it("commits Gemini's estimate for a food whose nutrition call fails transiently", async () => {
    const estimated = { kind: 'food', food_name: 'a turkey sandwich', calories: 420, protein: 28, carbs: 40, fat: 15 }
    split([estimated, workout])
    mocks.nutrition.mockRejectedValue(new Error('Modal API returned 503'))
    const result = await quickLog('sandwich and walking', requestId)
    expect(result.success).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({
      p_food_rows: [expect.objectContaining({ calories: 420, protein: 28, carbs: 40, fat: 15 })],
      p_items: [expect.objectContaining({ kind: 'food', nutritionSource: 'gemini' }), expect.objectContaining({ kind: 'workout' })],
    }))
  })

  it('does not commit a v2 unknown meal when Gemini supplied no usable estimate', async () => {
    split([{ kind: 'food', food_name: 'unidentified meal' }])
    mocks.nutrition.mockRejectedValue(new UnknownNutritionEstimateError())
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await quickLog('an unidentified meal', requestId)).toEqual({
      success: false,
      error: 'AI_PARSE_FAILED',
    })
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'get_quick_log_result',
      'get_quick_log_result',
    ])
  })

  it('recovers a committed retry without calling either AI service', async () => {
    const saved = { items: [{ kind: 'food', id: 'saved-id', name: 'sandwich', calories: 350, protein: 25, carbs: 35, fat: 12 }] }
    mocks.rpc.mockResolvedValue({ data: saved, error: null })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: true, ...saved })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.nutrition).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('preserves failure when the atomic save fails', async () => {
    split([food, workout])
    mocks.rpc.mockImplementation(async (name) => ({ data: null, error: name === 'commit_quick_log' ? { message: 'transaction failed' } : null }))
    expect(await quickLog('sandwich and walking', requestId)).toEqual({ success: false, error: 'DB_INSERT_FAILED' })
    expect(mocks.revalidate).not.toHaveBeenCalled()
  })

  it('answers "nothing to log" for an empty list, without writing or touching totals', async () => {
    split([])
    expect(await quickLog('is creatine safe to take every day?', requestId)).toEqual({
      success: true, nothingToLog: true, items: [],
    })
    expect(mocks.nutrition).not.toHaveBeenCalled()
    // Only the two idempotency lookups ran: no commit_quick_log, no request record.
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['get_quick_log_result', 'get_quick_log_result'])
    expect(mocks.revalidate).not.toHaveBeenCalled()
  })

  it('still reports an unusable reply as an error, not as nothing to log', async () => {
    mocks.completion.mockResolvedValue({ choices: [{ message: { content: 'Sorry, no JSON.' } }] })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'AI_PARSE_EMPTY' })
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'get_quick_log_result')).toBe(true)
  })

  it('returns a result committed meanwhile under the same request id instead of "nothing to log"', async () => {
    split([])
    const saved = { items: [{ kind: 'food', id: 'saved-id', name: 'two eggs', calories: 143, protein: 13, carbs: 1, fat: 10 }] }
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null }) // before parsing: nothing yet
      .mockResolvedValueOnce({ data: saved, error: null }) // the other request committed
    expect(await quickLog('two eggs', requestId)).toEqual({ success: true, ...saved })
  })

  it('commits only the logged part of a mixed input', async () => {
    split([{ kind: 'food', food_name: 'two eggs', calories: 150, protein: 12, carbs: 2, fat: 11 }])
    const result = await quickLog('I ate two eggs. Is creatine safe?', requestId)
    expect(result.success && !result.nothingToLog && result.items.map((i) => i.name)).toEqual(['Two eggs'])
    expect(mocks.rpc).toHaveBeenCalledWith('commit_quick_log', expect.objectContaining({
      p_food_rows: [expect.objectContaining({ food_name: 'Two eggs' })],
      p_workout_rows: [],
    }))
  })

  it('does not parse or write when the user is unauthenticated', async () => {
    mocks.auth.mockResolvedValue({ ok: false, result: { success: false, error: 'UNAUTHORIZED' } })
    expect(await quickLog('sandwich', requestId)).toEqual({ success: false, error: 'UNAUTHORIZED' })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
