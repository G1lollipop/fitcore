// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js'

type SetCookies = { cookies: { setAll: (cookies: { name: string; value: string; options: object }[]) => void } }
const { getUser, client } = vi.hoisted(() => ({ getUser: vi.fn(), client: { options: null as unknown } }))
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, options: unknown) => {
    client.options = options
    return { auth: { getUser } }
  },
}))

import proxy from '@/proxy'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const COOKIE = 'fc_onboarded'
const LEGACY_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature'
const SECRET_KEY = 'sb_secret_example'

const fetchMock = vi.fn<typeof fetch>()

function visit(path = '/', cookie?: string) {
  return proxy(new NextRequest(`https://fitcore.test${path}`, { headers: cookie ? { cookie } : undefined }))
}

function sentHeaders() {
  return new Headers(fetchMock.mock.calls[0][1]?.headers)
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.test')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_example')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SECRET_KEY)
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchMock.mockReset()
})

describe('onboarding lookup headers', () => {
  it('sends an sb_secret_ key only as apikey', async () => {
    fetchMock.mockResolvedValue(Response.json([{ user_id: USER_ID }]))
    await visit()
    expect(sentHeaders().get('apikey')).toBe(SECRET_KEY)
    expect(sentHeaders().has('authorization')).toBe(false)
  })

  it('sends a legacy JWT key as apikey and Bearer token', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', LEGACY_KEY)
    fetchMock.mockResolvedValue(Response.json([{ user_id: USER_ID }]))
    await visit()
    expect(sentHeaders().get('apikey')).toBe(LEGACY_KEY)
    expect(sentHeaders().get('authorization')).toBe(`Bearer ${LEGACY_KEY}`)
  })
})

describe('confirmed onboarding status', () => {
  it('caches an onboarded user for a year', async () => {
    fetchMock.mockResolvedValue(Response.json([{ user_id: USER_ID }]))
    const response = await visit()
    expect(response.headers.get('location')).toBeNull()
    expect(response.cookies.get(COOKIE)).toMatchObject({
      value: USER_ID,
      maxAge: 60 * 60 * 24 * 365,
    })
  })

  it('skips the lookup when the cookie matches the user', async () => {
    await visit('/', `${COOKIE}=${USER_ID}`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends a new user to onboarding without caching', async () => {
    fetchMock.mockResolvedValue(Response.json([]))
    const response = await visit()
    expect(response.headers.get('location')).toBe('https://fitcore.test/onboarding')
    expect(response.cookies.get(COOKIE)).toBeUndefined()
  })
})

describe('failed onboarding lookup', () => {
  const failures: [string, () => void][] = [
    ...[401, 403, 500, 503].map((status): [string, () => void] => [
      `HTTP ${status}`,
      () => fetchMock.mockResolvedValue(Response.json({ message: 'error' }, { status })),
    ]),
    ['a network error', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['a non-list body', () => fetchMock.mockResolvedValue(Response.json({}))],
    ['a missing key', () => vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')],
  ]

  it.each(failures)('%s: serves the page, logs, and caches nothing', async (_name, fail) => {
    fail()
    for (const path of ['/', '/onboarding']) {
      const response = await visit(path)
      expect(response.headers.get('location')).toBeNull()
      expect(response.cookies.get(COOKIE)).toBeUndefined()
    }
    expect(console.error).toHaveBeenCalledTimes(2)
  })

  it('checks again on the next request', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
    await visit()
    fetchMock.mockResolvedValueOnce(Response.json([]))
    const response = await visit()
    expect(response.headers.get('location')).toBe('https://fitcore.test/onboarding')
  })
})

describe('who is asking', () => {
  const nobody = (error: Error) => getUser.mockResolvedValue({ data: { user: null }, error })

  it.each([
    ['no session', new AuthSessionMissingError()],
    ['a deleted account', new AuthApiError('User not found', 403, 'user_not_found')],
  ])('%s: goes to sign-in', async (_name, error) => {
    nobody(error)
    expect((await visit()).headers.get('location')).toBe('https://fitcore.test/sign-in')
  })

  it.each([
    ['no connection', new AuthRetryableFetchError('fetch failed', 0)],
    ['a server error', new AuthRetryableFetchError('HTTP 503', 503)],
    ['too many requests', new AuthApiError('Request rate limit reached', 429, 'over_request_rate_limit')],
  ])('%s: is not taken for signed out', async (_name, error) => {
    nobody(error)
    expect((await visit()).headers.get('location')).toBeNull()
  })

  it('a redirect keeps a session that was renewed on the way', async () => {
    getUser.mockImplementation(async () => {
      ;(client.options as SetCookies).cookies.setAll([
        { name: 'sb-token', value: 'renewed', options: { path: '/', httpOnly: true } },
      ])
      return { data: { user: { id: USER_ID } } }
    })
    fetchMock.mockResolvedValue(Response.json([]))
    const response = await visit()
    expect(response.headers.get('location')).toBe('https://fitcore.test/onboarding')
    expect(response.cookies.get('sb-token')).toMatchObject({ value: 'renewed', httpOnly: true, path: '/' })
  })
})
