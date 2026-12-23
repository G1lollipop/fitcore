'use server'

import {
  addNutrition,
  isTransientAiFailure,
  splitQuickLog,
  type NutritionEstimate,
} from '@/lib/ai/quick-log-parser'
import { chargeGuestAiCredit, refundGuestAiCredit } from '@/lib/auth/guest-ai-credit'
import { authedUserId } from '@/lib/auth/require-user'
import { ActionError } from '@/lib/errors'
import { QUICK_LOG_MAX_CHARS } from '@/lib/validation/schemas'

/**
 * New numbers for an entry whose name was changed, from the Quick Log parser. A name that
 * lists several foods gets their sum. Nothing is stored: the form shows the numbers, and
 * its Save keeps them.
 */
export async function estimateFood(
  name: string
): Promise<{ success: true; data: NutritionEstimate } | { success: false; error: string }> {
  const a = await authedUserId()
  if (!a.ok) return a.result

  const text = typeof name === 'string' ? name.trim() : ''
  if (!text) return { success: false, error: ActionError.MISSING_PARAMS }
  if (text.length > QUICK_LOG_MAX_CHARS) {
    return { success: false, error: ActionError.FOOD_NAME_TOO_LONG }
  }

  const refusal = await chargeGuestAiCredit(a.userId, a.isGuest)
  if (refusal) return { success: false, error: refusal }

  try {
    const { segments } = await splitQuickLog(text)
    const foods = addNutrition(segments.filter((segment) => segment.kind === 'food'))
    if (foods.length === 0) return { success: false, error: ActionError.AI_PARSE_EMPTY }
    const sum = (field: keyof NutritionEstimate) =>
      Math.round(foods.reduce((total, food) => total + (food[field] ?? 0), 0))
    return {
      success: true,
      data: {
        calories: sum('calories'),
        protein: sum('protein'),
        carbs: sum('carbs'),
        fat: sum('fat'),
      },
    }
  } catch (error) {
    console.error('[estimateFood] failed:', error)
    if (!isTransientAiFailure(error)) return { success: false, error: ActionError.AI_PARSE_FAILED }
    await refundGuestAiCredit(a.userId, a.isGuest)
    return { success: false, error: ActionError.AI_UNAVAILABLE }
  }
}
