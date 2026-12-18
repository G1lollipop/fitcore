// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  charge: vi.fn(),
  runAgent: vi.fn(),
  buildUserContext: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ getUserOrNull: mocks.user }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: mocks.charge,
  refundGuestAiCredit: vi.fn(),
}))
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/lib/ai/agent', () => ({ runAgent: mocks.runAgent }))
vi.mock('@/lib/ai/model', () => ({ failoverReason: vi.fn() }))
vi.mock('@/lib/ai/user-context', () => ({ buildUserContext: mocks.buildUserContext }))

import { POST } from '../route'

const post = (body: string) =>
  POST(
    new Request('https://fitcore.example/api/ai/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  mocks.user.mockResolvedValue({ id: 'user-1', isGuest: false })
})

describe('POST /api/ai/chat request validation', () => {
  it('rejects a signed-out caller before reading the body', async () => {
    mocks.user.mockResolvedValue(null)
    const res = await post(JSON.stringify({ message: 'hi' }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('answers a missing, empty or non-text message with "message is required"', async () => {
    for (const body of [
      {},
      { message: '' },
      { message: '   ' },
      { message: 42 },
      { message: null },
    ]) {
      const res = await post(JSON.stringify(body))
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toEqual({ error: 'message is required' })
    }
  })

  it('answers other malformed bodies with "Invalid request", never zod wording', async () => {
    for (const body of [
      'not json',
      'null',
      '[]',
      '"hello"',
      JSON.stringify({ message: 'hi', conversationId: 7 }),
    ]) {
      const res = await post(body)
      expect(res.status, body).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid request' })
    }
  })

  it('does no AI work and charges no guest credit for an invalid request', async () => {
    await post(JSON.stringify({ message: '' }))
    await post('null')
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.buildUserContext).not.toHaveBeenCalled()
    expect(mocks.runAgent).not.toHaveBeenCalled()
  })
})
