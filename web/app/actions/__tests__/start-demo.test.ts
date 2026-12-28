import { beforeEach, expect, it, vi } from 'vitest'
import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { startDemo } from '../demo'

const mocks = vi.hoisted(() => ({
  seed: vi.fn(),
  settings: vi.fn(),
  user: vi.fn(),
  signIn: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ getUserOrNull: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createAuthServerClient: async () => ({
    auth: { getUser: mocks.user, signInAnonymously: mocks.signIn },
  }),
}))
vi.mock('@/lib/demo/seed-guest', () => ({ seedGuestDemo: mocks.seed }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.settings }) }) }) },
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.user.mockResolvedValue({ data: { user: { id: 'guest-1', is_anonymous: true } } })
})

it('leaves a guest alone when their account could not be read', async () => {
  mocks.settings.mockResolvedValue({ data: null, error: { message: 'connection reset' } })
  expect(await startDemo()).toEqual({ success: false, error: 'DEMO_UNAVAILABLE' })
  expect(mocks.seed).not.toHaveBeenCalled()
})

it('keeps what a guest has, and seeds only an account that is surely empty', async () => {
  mocks.settings.mockResolvedValue({ data: { user_id: 'guest-1' }, error: null })
  expect(await startDemo()).toEqual({ success: true })
  expect(mocks.seed).not.toHaveBeenCalled()

  mocks.settings.mockResolvedValue({ data: null, error: null })
  expect(await startDemo()).toEqual({ success: true })
  expect(mocks.seed).toHaveBeenCalledExactlyOnceWith('guest-1', false)
})

it('starts no new guest while Supabase cannot say who is signed in', async () => {
  mocks.user.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('HTTP 503', 503) })
  expect(await startDemo()).toEqual({ success: false, error: 'DEMO_UNAVAILABLE' })
  expect(mocks.signIn).not.toHaveBeenCalled()
})

it('seeds a new guest without looking first', async () => {
  mocks.user.mockResolvedValue({ data: { user: null } })
  mocks.signIn.mockResolvedValue({ data: { user: { id: 'guest-2' } }, error: null })
  expect(await startDemo()).toEqual({ success: true })
  expect(mocks.settings).not.toHaveBeenCalled()
  expect(mocks.seed).toHaveBeenCalledExactlyOnceWith('guest-2', true)
})
