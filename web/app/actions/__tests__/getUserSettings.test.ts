import { beforeEach, expect, it, vi } from 'vitest'
import { getUserSettings } from '../onboarding'

const mocks = vi.hoisted(() => ({ userId: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({ getUserIdOrNull: mocks.userId, authedUserId: vi.fn() }))
vi.mock('@/lib/ai/models/chat-completion', () => ({ createChatCompletion: vi.fn() }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) },
}))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.userId.mockReset().mockResolvedValue('user-1')
  mocks.read.mockReset()
})

it('returns the row, and null only when there is none', async () => {
  mocks.read.mockResolvedValueOnce({ data: { age: 30 }, error: null })
  expect(await getUserSettings()).toEqual({ age: 30 })
  mocks.read.mockResolvedValueOnce({ data: null, error: null })
  expect(await getUserSettings()).toBeNull()
})

it('fails when the read fails or nobody is signed in, without passing on database details', async () => {
  mocks.read.mockResolvedValue({ data: null, error: { message: 'secret detail' } })
  await expect(getUserSettings()).rejects.toThrow('Could not read the user settings')
  mocks.userId.mockResolvedValue(null)
  await expect(getUserSettings()).rejects.toThrow('UNAUTHORIZED')
})
