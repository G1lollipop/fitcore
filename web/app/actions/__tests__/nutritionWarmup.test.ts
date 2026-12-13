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
  it('skips v2 so dashboard loads do not wake a GPU worker', async () => {
    vi.stubEnv('NUTRITION_V2_URL', 'https://fitcore-nutrition-v2.modal.run')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await warmupNutritionApi()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.getUserIdOrNull).not.toHaveBeenCalled()
  })

  it('keeps the signed-in v1 warmup when v2 is unset', async () => {
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    mocks.getUserIdOrNull.mockResolvedValue('test-user')
    const fetchMock = vi.fn().mockResolvedValue(new Response(''))
    vi.stubGlobal('fetch', fetchMock)

    await warmupNutritionApi()

    expect(fetchMock).toHaveBeenCalledWith(
      NUTRITION_PARSE_API_URL,
      expect.objectContaining({ body: JSON.stringify({ meal: 'warmup' }) })
    )
  })
})
