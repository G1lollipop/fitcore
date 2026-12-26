import { beforeEach, expect, it, vi } from 'vitest'
import { signUpFromDemo } from '../auth'

const signOut = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createAuthServerClient: async () => ({
    auth: { signOut },
  }),
}))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('says whether the guest is really signed out', async () => {
  signOut.mockResolvedValueOnce({ error: null })
  expect(await signUpFromDemo()).toEqual({ success: true })
  signOut.mockResolvedValueOnce({ error: new Error('503') })
  expect(await signUpFromDemo()).toEqual({ success: false, error: 'SIGN_OUT_FAILED' })
})
