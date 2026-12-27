import { AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import { authedUserId, getUserIdOrNull, getUserOrNull, pageUser } from '../require-user'

const getUser = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({ createAuthServerClient: async () => ({ auth: { getUser } }) }))

it('tells "signed out" from "Supabase gave no answer"', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() })
  expect(await authedUserId()).toEqual({ ok: false, result: { success: false, error: 'UNAUTHORIZED' } })
  expect(await getUserOrNull()).toBeNull()
  expect(await pageUser()).toBeNull()

  getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('HTTP 503', 503) })
  expect(await authedUserId()).toEqual({ ok: false, result: { success: false, error: 'AUTH_UNAVAILABLE' } })
  expect(await getUserIdOrNull()).toBeNull()
  await expect(getUserOrNull()).rejects.toThrow('AUTH_UNAVAILABLE')
  await expect(pageUser()).rejects.toThrow('AUTH_UNAVAILABLE')

  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  expect(await authedUserId()).toEqual({ ok: true, userId: 'user-1', isGuest: false })
  expect(await pageUser()).toEqual({ id: 'user-1' })
})
