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
vi.mock('@/lib/supabaseClient', () => {
  // No stored history: every read answers an empty list.
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
  }
  for (const method of ['select', 'eq', 'order', 'limit']) query[method] = () => query
  return { supabase: { from: () => query } }
})
vi.mock('@/lib/ai/agent', () => ({ runAgent: mocks.runAgent }))
vi.mock('@/lib/ai/model', () => ({ failoverReason: () => null }))
vi.mock('@/lib/ai/user-context', () => ({ buildUserContext: mocks.buildUserContext }))

import { COACH_MESSAGE_MAX_LENGTH } from '@/lib/ai/coach-limits'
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

  it('refuses a message over the length limit, counted without surrounding spaces', async () => {
    const res = await post(JSON.stringify({ message: 'a'.repeat(COACH_MESSAGE_MAX_LENGTH + 1) }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: `message is longer than ${COACH_MESSAGE_MAX_LENGTH} characters`,
    })
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.runAgent).not.toHaveBeenCalled()

    mocks.runAgent.mockRejectedValue(new Error('stop here'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const atLimit = await post(JSON.stringify({ message: `  ${'a'.repeat(COACH_MESSAGE_MAX_LENGTH)}  ` }))
    expect(atLimit.status).toBe(200)
    await atLimit.text()
  })

  it('does no AI work and charges no guest credit for an invalid request', async () => {
    await post(JSON.stringify({ message: '' }))
    await post('null')
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.buildUserContext).not.toHaveBeenCalled()
    expect(mocks.runAgent).not.toHaveBeenCalled()
  })
})

describe('POST /api/ai/chat errors', () => {
  it('keeps the technical details of an unexpected error out of the reply', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cause = new Error('connect ECONNREFUSED 10.0.0.7:5432')
    mocks.runAgent.mockRejectedValue(cause)

    const body = await (await post(JSON.stringify({ message: 'hi' }))).text()

    expect(body).toBe('data: {"type":"error","message":""}\n\n')
    // They stay in the server log.
    expect(log).toHaveBeenCalledWith(expect.any(String), cause)
  })
})
