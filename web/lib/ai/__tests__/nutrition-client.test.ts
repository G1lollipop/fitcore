import { afterEach, describe, expect, it, vi } from 'vitest'
import { NUTRITION_PARSE_API_URL } from '../model'
import { fetchNutritionApi } from '../nutrition-client'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function stubV2(url = 'https://fitcore-nutrition-v2.modal.run') {
  vi.stubEnv('NUTRITION_V2_URL', url)
  vi.stubEnv('NUTRITION_V2_MODAL_KEY', 'test-modal-key')
  vi.stubEnv('NUTRITION_V2_MODAL_SECRET', 'test-modal-secret')
}

async function captureNutritionFailure(meal: string): Promise<Error> {
  try {
    await fetchNutritionApi(meal)
  } catch (error) {
    if (error instanceof Error) return error
  }
  throw new Error('Expected nutrition request to fail')
}

describe('nutrition API response validation', () => {
  it('keeps using the v1 Qwen endpoint when the v2 URL is unset', async () => {
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    vi.stubEnv('NUTRITION_V2_MODAL_KEY', 'leftover-key')
    vi.stubEnv('NUTRITION_V2_MODAL_SECRET', 'leftover-secret')
    const nutrition = { calories: 350, protein: 25, carbs: 35, fat: 12 }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(nutrition)))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchNutritionApi('a turkey sandwich')).toEqual(nutrition)
    expect(fetchMock).toHaveBeenCalledWith(
      NUTRITION_PARSE_API_URL,
      expect.objectContaining({
        body: JSON.stringify({ meal: 'a turkey sandwich' }),
        headers: { 'Content-Type': 'application/json' },
      })
    )
  })

  it('sends Modal credentials only to the configured v2 endpoint and marks its source', async () => {
    stubV2()
    const nutrition = { status: 'ok', calories: 350, protein: 25, carbs: 35, fat: 12 }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(nutrition)))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchNutritionApi('a turkey sandwich')).toEqual({
      calories: 350,
      protein: 25,
      carbs: 35,
      fat: 12,
      nutritionSource: 'gemma-v2',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://fitcore-nutrition-v2.modal.run',
      expect.objectContaining({
        body: JSON.stringify({ meal: 'a turkey sandwich' }),
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'Modal-Key': 'test-modal-key',
          'Modal-Secret': 'test-modal-secret',
        },
      })
    )
  })

  it('accepts the deployed nutrition v2 us-east Modal host', async () => {
    const url = 'https://g1lollipop--nutrition-v2.us-east.modal.run'
    stubV2(url)
    const nutrition = { status: 'ok', calories: 350, protein: 25, carbs: 35, fat: 12 }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(nutrition)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchNutritionApi('a turkey sandwich')).resolves.toMatchObject({
      nutritionSource: 'gemma-v2',
    })
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error' }))
  })

  it('treats an explicit v2 unknown as a distinct fallback signal', async () => {
    stubV2()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'unknown' }))))
    await expect(fetchNutritionApi('a meal')).rejects.toMatchObject({
      name: 'UnknownNutritionEstimateError',
      message: 'Nutrition model could not estimate this meal',
    })
  })

  it.each([
    ['HTTP', 'http://fitcore-nutrition-v2.modal.run'],
    ['bare domain', 'https://modal.run'],
    ['suffix attack', 'https://fitcore.modal.run.attacker.test'],
    ['subdomain attack', 'https://modal.run.attacker.test'],
    ['arbitrary nested Modal host', 'https://another.us-east.modal.run'],
    ['nested under deployed host', 'https://evil.g1lollipop--nutrition-v2.us-east.modal.run'],
    ['suffix after deployed host', 'https://g1lollipop--nutrition-v2.us-east.modal.run.attacker.test'],
    ['custom port', 'https://fitcore-nutrition-v2.modal.run:8443'],
    ['embedded user info', 'https://user:password@fitcore-nutrition-v2.modal.run'],
  ])('rejects an unsafe v2 URL (%s) before fetching', async (_label, url) => {
    stubV2(url)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const failure = await captureNutritionFailure('a meal')
    expect(failure.message).toBe('Nutrition v2 URL must be an HTTPS *.modal.run endpoint')
    expect(failure.message).not.toContain('test-modal-key')
    expect(failure.message).not.toContain('test-modal-secret')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['missing key', undefined, 'test-modal-secret'],
    ['blank secret', 'test-modal-key', '   '],
    ['header control characters', 'bad\r\nkey', 'test-modal-secret'],
  ])('rejects invalid v2 credentials (%s) before fetching', async (_label, key, secret) => {
    vi.stubEnv('NUTRITION_V2_URL', 'https://fitcore-nutrition-v2.modal.run')
    vi.stubEnv('NUTRITION_V2_MODAL_KEY', key)
    vi.stubEnv('NUTRITION_V2_MODAL_SECRET', secret)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const failure = await captureNutritionFailure('a meal')
    expect(failure.message).toBe('Nutrition v2 requires valid Modal credentials')
    expect(failure.message).not.toContain('test-modal-key')
    expect(failure.message).not.toContain('test-modal-secret')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    { calories: -1, protein: 25, carbs: 35, fat: 12 },
    { calories: 'invalid', protein: 25, carbs: 35, fat: 12 },
    { calories: 350, protein: 25 },
  ])('rejects malformed v1 nutrition instead of saving an estimate of zero: %j', async (nutrition) => {
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(nutrition))))
    await expect(fetchNutritionApi('sandwich')).rejects.toThrow('invalid response')
  })

  it.each([
    { status: 'success', calories: 350, protein: 25, carbs: 35, fat: 12 },
    { status: 'ok', calories: -1, protein: 25, carbs: 35, fat: 12 },
    { status: 'unknown', calories: 0 },
    { status: 'ok', calories: 350, protein: 25, carbs: 35 },
  ])('rejects malformed v2 responses without using their numbers: %j', async (nutrition) => {
    stubV2()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(nutrition))))
    await expect(fetchNutritionApi('sandwich')).rejects.toThrow('invalid response')
  })

  it('accepts a zero estimate from v1 and keeps only its four numbers', async () => {
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    const reply = { calories: 0, protein: 0, carbs: 0, fat: 0, model: 'qwen2.5-3b', extra: true }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(reply))))
    expect(await fetchNutritionApi('a glass of water')).toEqual({
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
    })
  })

  it('accepts a zero v2 estimate but rejects v2 replies with unknown properties', async () => {
    stubV2()
    const zeros = { status: 'ok', calories: 0, protein: 0, carbs: 0, fat: 0 }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(zeros))))
    expect(await fetchNutritionApi('black coffee')).toEqual({
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      nutritionSource: 'gemma-v2',
    })

    for (const reply of [
      { ...zeros, calories: 350, model_version: 'p6' },
      { status: 'unknown', reason: 'no match' },
      { status: 'ok', calories: 350, protein: 25, carbs: 35, fat: '12' },
      null,
      [zeros],
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(reply))))
      await expect(fetchNutritionApi('sandwich'), JSON.stringify(reply)).rejects.toThrow(
        'invalid response'
      )
    }
  })

  it('does not follow a redirect or expose the endpoint in request errors', async () => {
    stubV2()
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed for https://secret.modal.run'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchNutritionApi('sandwich')).rejects.toThrow('fetch failed')
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ redirect: 'error' }))
  })

  it('reports an unavailable nutrition service by status only', async () => {
    vi.stubEnv('NUTRITION_V2_URL', undefined)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })))
    await expect(fetchNutritionApi('sandwich')).rejects.toThrow('Modal API returned 503')
  })
})
