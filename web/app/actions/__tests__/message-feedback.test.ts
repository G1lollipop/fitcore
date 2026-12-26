// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const upsert = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1' }),
}))
vi.mock('@/lib/supabaseClient', () => {
  const message = {
    id: 'm1',
    role: 'assistant',
    content: 'Yes.',
    conversation_id: null,
    created_at: '2026-12-25T12:00:00Z',
  }
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: message, error: null }),
    upsert,
  }
  return { supabase: { from: () => query } }
})

import { submitMessageFeedback, type SubmitFeedbackInput } from '../chat'

const work = (n: number) => ({
  id: `chunk-${n}`,
  title: `Protein and muscle ${n}`,
  source: `${n}.md`,
  snippet: 'a'.repeat(181),
  score: 0.6,
})
const rate = (citations?: unknown) =>
  submitMessageFeedback({ messageId: 'm1', rating: 1, citations } as SubmitFeedbackInput)

beforeEach(() => upsert.mockReset().mockResolvedValue({ error: null }))

it('stores the works under a rated answer, and only what a work has', async () => {
  const works = Array.from({ length: 20 }, (_, i) => work(i))
  expect(await rate(works.map((one) => ({ ...one, extra: 'x' })))).toEqual({ success: true })
  expect(upsert.mock.calls[0]![0].citations).toEqual(works)
  expect(await rate()).toEqual({ success: true })
  expect(upsert.mock.calls[1]![0].citations).toEqual([])
})

it.each([
  ['more than an answer can hold', Array.from({ length: 1000 }, (_, i) => work(i))],
  ['one endless text', [{ ...work(1), snippet: 'a'.repeat(100_000) }]],
  ['something else', { any: 'thing' }],
  ['a list of something else', [1, 2]],
])('refuses %s', async (_, citations) => {
  expect(await rate(citations)).toEqual({ success: false, error: 'VALIDATION_FAILED' })
  expect(upsert).not.toHaveBeenCalled()
})
