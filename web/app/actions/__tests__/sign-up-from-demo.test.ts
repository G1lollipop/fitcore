import { beforeEach, expect, it, vi } from 'vitest'
import { signOut as signOutAction, signUpFromDemo } from '../auth'

const signOut = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createAuthServerClient: async () => ({
    auth: { signOut },
  }),
}))
const redirect = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ redirect }))

beforeEach(() => {
  signOut.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('says whether the guest is really signed out', async () => {
  signOut.mockResolvedValueOnce({ error: null })
  expect(await signUpFromDemo()).toEqual({ success: true })
  signOut.mockResolvedValueOnce({ error: new Error('503') })
  expect(await signUpFromDemo()).toEqual({ success: false, error: 'SIGN_OUT_FAILED' })
})

it('signs this device out even when Supabase cannot be told', async () => {
  signOut.mockResolvedValueOnce({ error: new Error('503') }).mockResolvedValueOnce({ error: null })
  await signOutAction()
  expect(signOut).toHaveBeenLastCalledWith({ scope: 'local' })
  expect(redirect).toHaveBeenCalledWith('/sign-in')
})
