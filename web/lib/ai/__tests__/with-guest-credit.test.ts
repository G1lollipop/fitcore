// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const credit = vi.hoisted(() => ({ charge: vi.fn(), refund: vi.fn() }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: credit.charge,
  refundGuestAiCredit: credit.refund,
}))

import { AttemptTimeoutError } from '../model'
import { withGuestAiCredit } from '../with-guest-credit'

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
    ['is out of quota', Object.assign(new Error('429'), { status: 429 })],
    ['is overloaded', Object.assign(new Error('503'), { status: 503 })],
    ['was too slow', new AttemptTimeoutError('gemini', 30_000)],
    ['could not be reached', new Error('Connection error.')],
  ])('gives the action back when the model %s', async (_, error) => {
    await expect(withGuestAiCredit(guest, () => Promise.reject(error))).rejects.toBe(error)
    expect(credit.refund.mock.calls).toEqual([['guest-1', true]])
  })

  it.each([
    ['the provider turned the request down', Object.assign(new Error('400'), { status: 400 })],
    ['the provider had an error of its own', Object.assign(new Error('500'), { status: 500 })],
    ['a model answered, but not with anything usable', new SyntaxError('Unexpected token')],
  ])('keeps it when %s', async (_, error) => {
    await expect(withGuestAiCredit(guest, () => Promise.reject(error))).rejects.toBe(error)
    expect(credit.refund).not.toHaveBeenCalled()
  })
})
