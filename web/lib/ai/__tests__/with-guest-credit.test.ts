// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const credit = vi.hoisted(() => ({ charge: vi.fn(), refund: vi.fn() }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: credit.charge,
  refundGuestAiCredit: credit.refund,
}))

import { AttemptTimeoutError, GEMINI_GENERATION_MODELS, LAST_RESORT_MODEL, withModelFallback } from '../model'
import { withGuestAiCredit } from '../with-guest-credit'

const status = (code: number) => Object.assign(new Error(`${code}`), { status: code })
const guest = { userId: 'guest-1', isGuest: true }

beforeEach(() => {
  credit.charge.mockReset().mockResolvedValue(null)
  credit.refund.mockReset().mockResolvedValue(undefined)
})

describe('withGuestAiCredit', () => {
  it('asks nothing when the guest has no action left', async () => {
    credit.charge.mockResolvedValue('DEMO_LIMIT_REACHED')
    const ask = vi.fn()
    await expect(withGuestAiCredit(guest, ask)).resolves.toEqual({ refusal: 'DEMO_LIMIT_REACHED' })
    expect(ask).not.toHaveBeenCalled()
    expect(credit.refund).not.toHaveBeenCalled()
  })

  it('charges once for an answer and gives nothing back', async () => {
    await expect(withGuestAiCredit(guest, async () => 'hi')).resolves.toEqual({ answer: 'hi' })
    expect(credit.charge.mock.calls).toEqual([['guest-1', true]])
    expect(credit.refund).not.toHaveBeenCalled()
  })

  it.each([
    ['is out of quota', status(429)],
    ['is unavailable', status(503)],
  ])('gives the action back when the provider %s', async (_, error) => {
    await expect(withGuestAiCredit(guest, () => Promise.reject(error))).rejects.toBe(error)
    expect(credit.refund.mock.calls).toEqual([['guest-1', true]])
  })

  it.each([
    ['the models took too long', new AttemptTimeoutError('gemini', 30_000)],
    ['the provider took too long', status(504)],
    ['the connection was lost, maybe after the model had answered', new Error('Connection error.')],
    ['the provider turned the request down', status(400)],
    ['the provider had an error of its own', status(500)],
    ['a model answered, but not with anything usable', new SyntaxError('Unexpected token')],
  ])('keeps it when %s', async (_, error) => {
    await expect(withGuestAiCredit(guest, () => Promise.reject(error))).rejects.toBe(error)
    expect(credit.refund).not.toHaveBeenCalled()
  })

  // A guest can make a model too slow, so one timeout is enough, whatever stopped the others.
  describe('when several models are tried', () => {
    const [first, second, third] = GEMINI_GENERATION_MODELS
    const quota = status(429)
    const down = status(503)
    it.each([
      ['gives it back when all are out of quota or unavailable', [first, second, third], [quota, down, quota], 1],
      ['also with the last resort', [first, LAST_RESORT_MODEL], [quota, down, down], 1],
      ['keeps it when the first was too slow', [first, second, third], ['slow', down, quota], 0],
      ['keeps it when the last was too slow', [first, second, third], [quota, down, 'slow'], 0],
      ['keeps it when only the last resort was too slow', [first, LAST_RESORT_MODEL], [quota, 'slow'], 0],
    ] as const)('%s', async (_, models, outcomes, refunds) => {
      const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
      let i = 0
      const ask = () =>
        withModelFallback(
          models,
          () => {
            const outcome = outcomes[i++]!
            return outcome === 'slow' ? new Promise<never>(() => {}) : Promise.reject(outcome)
          },
          { attemptTimeoutMs: 40, totalTimeoutMs: 200 }
        )
      await expect(withGuestAiCredit(guest, ask)).rejects.toThrow()
      expect(i).toBe(outcomes.length)
      expect(credit.refund).toHaveBeenCalledTimes(refunds)
      log.mockRestore()
    })
  })
})
