'use server'

import { isTransientAiFailure } from '@/lib/ai/models/model'
import { addNutrition, splitQuickLog, type NutritionEstimate } from '@/lib/ai/quick-log/quick-log-parser'
import { withGuestAiCredit } from '@/lib/ai/models/with-guest-credit'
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

  try {
    const asked = await withGuestAiCredit(a, () => splitQuickLog(text))
    if (asked.refusal) return { success: false, error: asked.refusal }
    const foods = addNutrition(asked.answer.segments.filter((segment) => segment.kind === 'food'))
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
    return {
      success: false,
      error: isTransientAiFailure(error) ? ActionError.AI_UNAVAILABLE : ActionError.AI_PARSE_FAILED,
    }
  }
}
