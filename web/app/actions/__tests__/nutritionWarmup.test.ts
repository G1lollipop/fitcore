import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getUserIdOrNull: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({ getUserIdOrNull: mocks.getUserIdOrNull }))

import { NUTRITION_PARSE_API_URL } from '@/lib/ai/model'
import { warmupNutritionApi } from '../nutritionWarmup'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('nutrition dashboard warmup', () => {
  it('skips warmup when NUTRITION_WARMUP_ENABLED is missing', async () => {
    vi.stubEnv('NUTRITION_WARMUP_ENABLED', undefined)
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue('test-user')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await warmupNutritionApi()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.getUserIdOrNull).not.toHaveBeenCalled()
  })

  it.each(['false', '0', '1', '', 'TRUE', ' true '])(
    'skips warmup when NUTRITION_WARMUP_ENABLED is %j',
    async (value) => {
      vi.stubEnv('NUTRITION_WARMUP_ENABLED', value)
      vi.stubEnv('NUTRITION_V2_URL', undefined)
      mocks.getUserIdOrNull.mockResolvedValue('test-user')
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      await warmupNutritionApi()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(mocks.getUserIdOrNull).not.toHaveBeenCalled()
    }
  )

  it.each(['https://fitcore-nutrition-v2.modal.run', ''])(
    'skips v2 (%j) even when NUTRITION_WARMUP_ENABLED=true',
    async (v2Url) => {
      vi.stubEnv('NUTRITION_WARMUP_ENABLED', 'true')
      vi.stubEnv('NUTRITION_V2_URL', v2Url)
      mocks.getUserIdOrNull.mockResolvedValue('test-user')
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      await warmupNutritionApi()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(mocks.getUserIdOrNull).not.toHaveBeenCalled()
    }
  )

  it('skips signed-out callers even when NUTRITION_WARMUP_ENABLED=true', async () => {
    vi.stubEnv('NUTRITION_WARMUP_ENABLED', 'true')
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue(null)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await warmupNutritionApi()

    expect(mocks.getUserIdOrNull).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('warms legacy v1 when explicitly enabled for a signed-in user and v2 is unset', async () => {
    vi.stubEnv('NUTRITION_WARMUP_ENABLED', 'true')
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue('test-user')
    const fetchMock = vi.fn().mockResolvedValue(new Response(''))
    vi.stubGlobal('fetch', fetchMock)

    await warmupNutritionApi()

    expect(mocks.getUserIdOrNull).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      NUTRITION_PARSE_API_URL,
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meal: 'warmup' }),
      })
    )
  })

  it('swallows transient fetch rejection during enabled v1 warmup', async () => {
    vi.stubEnv('NUTRITION_WARMUP_ENABLED', 'true')
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue('test-user')
    const fetchMock = vi.fn().mockRejectedValue(new Error('network unavailable'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(warmupNutritionApi()).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ignores non-ok HTTP responses during enabled v1 warmup', async () => {
    vi.stubEnv('NUTRITION_WARMUP_ENABLED', 'true')
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue('test-user')
    const fetchMock = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(warmupNutritionApi()).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
