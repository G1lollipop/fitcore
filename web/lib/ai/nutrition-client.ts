import { NUTRITION_PARSE_API_URL } from '@/lib/ai/model'
import { z } from 'zod'

const FETCH_TIMEOUT_MS = 60_000
const NUTRITION_V2_MODAL_HOST = 'g1lollipop--nutrition-v2.us-east.modal.run'
const nutritionSchema = z.object({
  calories: z.number().finite().nonnegative(),
  protein: z.number().finite().nonnegative(),
  carbs: z.number().finite().nonnegative(),
  fat: z.number().finite().nonnegative(),
})

const nutritionV2ResponseSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('ok'),
      calories: z.number().finite().nonnegative(),
      protein: z.number().finite().nonnegative(),
      carbs: z.number().finite().nonnegative(),
      fat: z.number().finite().nonnegative(),
    })
    .strict(),
  z.object({ status: z.literal('unknown') }).strict(),
])

export type NutritionModelSource = 'qwen' | 'gemma-v2'

export interface NutritionApiResponse {
  calories: number
  protein: number
  carbs: number
  fat: number
  /** Present for a successful response from the opt-in v2 endpoint. */
  nutritionSource?: NutritionModelSource
}

/** A valid v2 response that explicitly says it cannot estimate this meal. */
export class UnknownNutritionEstimateError extends Error {
  constructor() {
    super('Nutrition model could not estimate this meal')
    this.name = 'UnknownNutritionEstimateError'
  }
}

interface NutritionApiConfig {
  url: string
  headers: Record<string, string>
  version: 'v1' | 'v2'
}

/** Whether v2 was configured at all; used to suppress the paid dashboard warmup. */
export function hasNutritionV2UrlConfigured(): boolean {
  return process.env.NUTRITION_V2_URL !== undefined
}

function getNutritionApiConfig(): NutritionApiConfig {
  const url = process.env.NUTRITION_V2_URL
  if (url === undefined) {
    return {
      url: NUTRITION_PARSE_API_URL,
      headers: { 'Content-Type': 'application/json' },
      version: 'v1',
    }
  }

  const modalKey = process.env.NUTRITION_V2_MODAL_KEY
  const modalSecret = process.env.NUTRITION_V2_MODAL_SECRET
  if (!isSafeModalCredential(modalKey) || !isSafeModalCredential(modalSecret)) {
    throw new Error('Nutrition v2 requires valid Modal credentials')
  }

  if (!isAllowedModalUrl(url)) {
    throw new Error('Nutrition v2 URL must be an HTTPS *.modal.run endpoint')
  }

  return {
    url,
    headers: {
      'Content-Type': 'application/json',
      'Modal-Key': modalKey,
      'Modal-Secret': modalSecret,
    },
    version: 'v2',
  }
}

function isSafeModalCredential(value: string | undefined): value is string {
  return Boolean(
    value &&
      value.trim() === value &&
      value.length > 0 &&
      !/[\u0000-\u001f\u007f]/.test(value)
  )
}

function isAllowedModalUrl(value: string): boolean {
  if (!value || value.trim() !== value || /[\u0000-\u0020\u007f]/.test(value)) return false

  try {
    const url = new URL(value)
    // Modal credentials may only go to one actual *.modal.run host over HTTPS.
    // Disallow custom ports, user info, and fragments that can hide a bad URL.
    const modalHostname = url.hostname.toLowerCase()
    return (
      url.protocol === 'https:' &&
      (modalHostname === NUTRITION_V2_MODAL_HOST ||
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.modal\.run$/.test(modalHostname)) &&
      (url.port === '' || url.port === '443') &&
      !url.username &&
      !url.password &&
      !url.hash
    )
  } catch {
    return false
  }
}

export async function fetchNutritionApi(meal: string): Promise<NutritionApiResponse> {
  const config = getNutritionApiConfig()
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await fetch(config.url, {
        method: 'POST',
        headers: config.headers,
        body: JSON.stringify({ meal }),
        signal: controller.signal,
        ...(config.version === 'v2' ? { redirect: 'error' as const } : {}),
      })
    } catch {
      if (controller.signal.aborted) {
        const timeoutError = new Error('Nutrition API request timed out')
        timeoutError.name = 'AbortError'
        throw timeoutError
      }
      // Do not forward fetch's URL-bearing message into server action logs.
      throw new TypeError('fetch failed')
    }

    if (!response.ok) {
      throw new Error(`Modal API returned ${response.status}`)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new Error('Nutrition API returned an invalid response')
    }

    if (config.version === 'v1') {
      const parsed = nutritionSchema.safeParse(body)
      if (!parsed.success) throw new Error('Nutrition API returned an invalid response')
      return parsed.data
    }

    const parsed = nutritionV2ResponseSchema.safeParse(body)
    if (!parsed.success) throw new Error('Nutrition API returned an invalid response')
    if (parsed.data.status === 'unknown') throw new UnknownNutritionEstimateError()

    return {
      calories: parsed.data.calories,
      protein: parsed.data.protein,
      carbs: parsed.data.carbs,
      fat: parsed.data.fat,
      nutritionSource: 'gemma-v2',
    }
  } finally {
    clearTimeout(timeoutId)
  }
}
