import { checkNutrition, NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

/**
 * The separate foods in one photographed meal. The meal is stored as one entry;
 * its parts only live in the result panel, to correct that entry's total.
 */
export interface MealPart extends Nutrition {
  name: string
}

/** How much of a part was eaten, against what the AI saw. */
export const PORTIONS = [0.5, 1, 1.5, 2] as const
/** `0`: the part was removed. */
export type Portion = 0 | (typeof PORTIONS)[number]

const MAX_PARTS = 12

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The parts from an AI reply, made to add up to `total` exactly. If any part is
 * malformed, or together they are clearly not the total, the whole meal is the
 * only part: the total never depends on them.
 */
export function readMealParts(raw: unknown, name: string, total: Nutrition): MealPart[] {
  const whole: MealPart[] = [{ name, ...total }]
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PARTS) return whole

  const parts: MealPart[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string' || !item.name.trim()) return whole
    const { values, problems } = checkNutrition(item)
    if (problems.some((problem) => problem !== 'mismatch')) return whole
    parts.push({ name: item.name.trim().slice(0, 100), ...values })
  }

  for (const field of NUTRITION_FIELDS) {
    const gap = total[field] - parts.reduce((sum, part) => sum + part[field], 0)
    // Rounding, not a different meal.
    if (Math.abs(gap) > Math.max(field === 'calories' ? 25 : 5, 0.1 * total[field])) return whole
    const largest = parts.reduce((a, b) => (b[field] > a[field] ? b : a))
    largest[field] += gap
    if (largest[field] < 0) return whole
  }
  return parts
}

/** `1` is the part exactly as it was. */
export function scalePart(part: Nutrition, portion: Portion): Nutrition {
  if (portion === 1) {
    const { calories, protein, carbs, fat } = part
    return { calories, protein, carbs, fat }
  }
  return {
    calories: Math.round(part.calories * portion),
    protein: Math.round(part.protein * portion),
    carbs: Math.round(part.carbs * portion),
    fat: Math.round(part.fat * portion),
  }
}

/** The meal's total: the sum of its parts as shown, so the list always adds up. */
export function mealTotal(parts: readonly MealPart[], portions: readonly Portion[]): Nutrition {
  const total: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0 }
  parts.forEach((part, i) => {
    const scaled = scalePart(part, portions[i] ?? 1)
    for (const field of NUTRITION_FIELDS) total[field] += scaled[field]
  })
  return total
}

/** A meal must not keep the name of a food the user took out of it. */
export function mealName(
  original: string,
  parts: readonly MealPart[],
  portions: readonly Portion[]
): string {
  if (!portions.includes(0)) return original
  const left = parts.filter((_, i) => portions[i] !== 0).map((part) => part.name)
  return left.join(', ').slice(0, 200)
}
