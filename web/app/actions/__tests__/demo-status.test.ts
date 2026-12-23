import { beforeEach, expect, it, vi } from 'vitest'
import { GUEST_AI_DAILY_LIMIT, GUEST_AI_LIMIT } from '@/lib/auth/guest-ai-credit'
import { getDemoStatus } from '../demo'

const mocks = vi.hoisted(() => ({ user: vi.fn(), own: vi.fn(), shared: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({ getUserOrNull: mocks.user }))
vi.mock('@/lib/supabase/server', () => ({ createAuthServerClient: vi.fn() }))
vi.mock('@/lib/demo/seed-guest', () => ({ seedGuestDemo: vi.fn() }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ eq: mocks.own, gt: mocks.shared }) }) },
}))

const uses = (own: number, shared: number) => {
  mocks.own.mockResolvedValue({ count: own, error: null })
  mocks.shared.mockResolvedValue({ count: shared, error: null })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user.mockResolvedValue({ id: 'guest-1', isGuest: true })
  uses(0, 0)
})

it('counts what is left of the guest’s own allowance', async () => {
  uses(2, GUEST_AI_DAILY_LIMIT - 1)
  expect(await getDemoStatus()).toEqual({
    isGuest: true,
    ai: { left: GUEST_AI_LIMIT - 2, limit: GUEST_AI_LIMIT },
  })
  expect(mocks.own).toHaveBeenCalledWith('user_id', 'guest-1')
})

it('promises nothing once all guests together used the day’s allowance, and sends no number', async () => {
  uses(0, GUEST_AI_DAILY_LIMIT)
  expect(await getDemoStatus()).toEqual({ isGuest: true, ai: 'used-up' })
  const [column, since] = mocks.shared.mock.calls[0]!
  expect(column).toBe('used_at')
  expect(Math.abs(Date.now() - 24 * 60 * 60 * 1000 - Date.parse(since))).toBeLessThan(60_000)
})

it('names the guest’s own limit first, as the refusal does', async () => {
  uses(GUEST_AI_LIMIT, GUEST_AI_DAILY_LIMIT)
  expect(await getDemoStatus()).toEqual({ isGuest: true, ai: { left: 0, limit: GUEST_AI_LIMIT } })
})

it.each(['own', 'shared'] as const)('does not guess when the %s use cannot be read', async (which) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks[which].mockResolvedValue({ count: null, error: { message: 'down' } })
  expect(await getDemoStatus()).toEqual({ isGuest: true, ai: null })
})

it('reads nothing for a signed-up user', async () => {
  mocks.user.mockResolvedValue({ id: 'user-1', isGuest: false })
  expect(await getDemoStatus()).toEqual({ isGuest: false })
  expect(mocks.own).not.toHaveBeenCalled()
})
