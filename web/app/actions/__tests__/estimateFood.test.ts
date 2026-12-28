import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  split: vi.fn(),
  charge: vi.fn(),
  refund: vi.fn(),
  user: vi.fn(),
}))
vi.unmock('@/app/actions/estimateFood')
vi.mock('@/lib/ai/models/openai-compatible-client', () => ({ openai: {} }))
vi.mock('@/lib/ai/quick-log/quick-log-parser', async (original) => ({
  ...(await original<object>()),
  splitQuickLog: mocks.split,
}))
vi.mock('@/lib/auth/require-user', () => ({ authedUserId: mocks.user }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: mocks.charge,
  refundGuestAiCredit: mocks.refund,
}))

import { estimateFood } from '../estimateFood'

const soup = {
  kind: 'food',
  food_name: 'tomato soup',
  calories: 180.4,
  protein: 4,
  carbs: 24,
  fat: 7,
}
const bread = { kind: 'food', food_name: 'bread', calories: 90, protein: 3, carbs: 17, fat: 1 }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user.mockResolvedValue({ ok: true, userId: 'guest-1', isGuest: true })
  mocks.charge.mockResolvedValue(null)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('estimateFood', () => {
  it('gives the numbers for a name, and the sum for a name with several foods', async () => {
    mocks.split.mockResolvedValue({ segments: [soup, bread] })
    expect(await estimateFood(' tomato soup and bread ')).toEqual({
      success: true,
      data: { calories: 270, protein: 7, carbs: 41, fat: 8 },
    })
    expect(mocks.split).toHaveBeenCalledWith('tomato soup and bread')
    expect(mocks.charge).toHaveBeenCalledTimes(1)
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it.each([
    ['no food', [], 'AI_PARSE_EMPTY'],
    ['only a workout', [{ kind: 'workout', workout_name: 'run' }], 'AI_PARSE_EMPTY'],
    ['numbers nobody can use', [{ ...soup, calories: -5 }], 'AI_PARSE_FAILED'],
  ])('gives no numbers for %s', async (_, segments, error) => {
    mocks.split.mockResolvedValue({ segments })
    expect(await estimateFood('something')).toEqual({ success: false, error })
  })

  it('gives a guest the AI action back when no model can answer', async () => {
    mocks.split.mockRejectedValue(Object.assign(new Error('quota'), { status: 429 }))
    expect(await estimateFood('soup')).toEqual({ success: false, error: 'AI_UNAVAILABLE' })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })

  it('asks no model without a user, a name or an AI action left', async () => {
    expect(await estimateFood('  ')).toMatchObject({ error: 'MISSING_PARAMS' })
    expect(await estimateFood('x'.repeat(1001))).toMatchObject({ error: 'FOOD_NAME_TOO_LONG' })
    mocks.charge.mockResolvedValueOnce('DEMO_LIMIT_REACHED')
    expect(await estimateFood('soup')).toEqual({ success: false, error: 'DEMO_LIMIT_REACHED' })
    mocks.user.mockResolvedValueOnce({
      ok: false,
      result: { success: false, error: 'UNAUTHORIZED' },
    })
    expect(await estimateFood('soup')).toMatchObject({ error: 'UNAUTHORIZED' })
    expect(mocks.split).not.toHaveBeenCalled()
  })
})
