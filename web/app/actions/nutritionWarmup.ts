'use server'

import { NUTRITION_PARSE_API_URL } from '@/lib/ai/model'
import { hasNutritionV2UrlConfigured } from '@/lib/ai/nutrition-client'
import { getUserIdOrNull } from '@/lib/auth/require-user'

export async function warmupNutritionApi(): Promise<void> {
  // Require explicit opt-in so local, preview, or unconfigured servers never
  // wake the legacy v1 GPU endpoint on dashboard load.
  if (process.env.NUTRITION_WARMUP_ENABLED !== 'true') return
  // v2 may use a dedicated GPU worker, so avoid waking it on dashboard load.
  if (hasNutritionV2UrlConfigured()) return
  // Only signed-in users may wake the GPU endpoint (it bills per cold start).
  if (!(await getUserIdOrNull())) return
  try {
    await fetch(NUTRITION_PARSE_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meal: 'warmup' }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    // Silently ignore warmup failures — the actual parse calls have their own
    // error handling. The warmup is purely a cold-start hedge.
  }
}
