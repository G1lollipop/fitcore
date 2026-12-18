// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const exchangeCodeForSession = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createAuthServerClient: async () => ({ auth: { exchangeCodeForSession } }),
}))

import { GET } from '../route'

const origin = 'https://fitcore.example'
const callback = (query: string) => GET(new Request(`${origin}/auth/callback?${query}`))
const withNext = (next: string) => `code=synthetic-code&next=${encodeURIComponent(next)}`

beforeEach(() => {
  exchangeCodeForSession.mockReset()
  exchangeCodeForSession.mockResolvedValue({ data: {}, error: null })
})

describe('GET /auth/callback', () => {
  it('exchanges the code and opens the home page by default', async () => {
    const res = await callback('code=synthetic-code')

    expect(exchangeCodeForSession).toHaveBeenCalledWith('synthetic-code')
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(`${origin}/`)
  })

  it('opens the requested in-app path, with its query', async () => {
    const res = await callback(withNext('/onboarding?reassess=true'))

    expect(res.headers.get('location')).toBe(`${origin}/onboarding?reassess=true`)
  })

  it('keeps the redirect on this site for any next value', async () => {
    for (const next of [
      '@evil.example',
      '@evil.example/onboarding',
      '//evil.example',
      '/\\evil.example',
      'https://evil.example/',
      'javascript:alert(1)',
      'onboarding',
    ]) {
      const location = new URL((await callback(withNext(next))).headers.get('location')!)

      expect(location.origin, next).toBe(origin)
      expect(location.username + location.password, next).toBe('')
    }
  })

  it('returns to sign-in when the exchange fails or there is no code', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    exchangeCodeForSession.mockResolvedValue({ data: {}, error: { message: 'invalid grant' } })

    const failed = await callback(withNext('/onboarding'))
    expect(failed.headers.get('location')).toBe(`${origin}/sign-in?error=auth`)

    const noCode = await callback(`next=${encodeURIComponent('@evil.example')}`)
    expect(noCode.headers.get('location')).toBe(`${origin}/sign-in?error=auth`)

    // Only the request that carried a code tried an exchange.
    expect(exchangeCodeForSession).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })
})
