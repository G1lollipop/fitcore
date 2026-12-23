import { checkNutrition, NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

/**
 * The separate foods in one photographed meal. The meal is stored as one entry;
 * its parts only live on the meal page, to correct that entry's total.
 */
export interface MealPart extends Nutrition {
  name: string
  /** As people say it: "1 bowl", "2 slices". Only shown, never calculated with or stored. */
  amount?: string
}

/** How much was eaten, against what is written down. */
export const PORTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const
/** `0`: the part was removed. */
export type Portion = 0 | (typeof PORTIONS)[number]

/** More foods than this are not a list anyone checks. */
const MAX_PARTS = 12
/** More than this is not an answer about one meal. */
const MAX_RAW_PARTS = 60
/** The smallest foods of a table with more than `MAX_PARTS`, as one. */
const OTHER_DISHES = 'Other small dishes'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The parts from an AI reply, made to add up to `total` exactly. If any part is
 * malformed, or together they are clearly not the total, the whole meal is the
 * only part: the total never depends on them.
 */
export function readMealParts(raw: unknown, name: string, total: Nutrition): MealPart[] {
  const whole: MealPart[] = [{ name, ...total }]
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RAW_PARTS) return whole

  const parts: MealPart[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string' || !item.name.trim()) return whole
    const { values, problems } = checkNutrition(item)
    if (problems.some((problem) => problem !== 'mismatch')) return whole
    const amount = readAmount(item.amount)
    parts.push({ name: item.name.trim().slice(0, 100), ...values, ...(amount && { amount }) })
  }

  for (const field of NUTRITION_FIELDS) {
    const gap = total[field] - parts.reduce((sum, part) => sum + part[field], 0)
    // Rounding, not a different meal.
    if (Math.abs(gap) > Math.max(field === 'calories' ? 25 : 5, 0.1 * total[field])) return whole
    const largest = parts.reduce((a, b) => (b[field] > a[field] ? b : a))
    largest[field] += gap
    if (largest[field] < 0) return whole
  }
  return groupSmallest(parts)
}

/** A few words on one line. Anything longer is not an amount, and is left out. */
function readAmount(raw: unknown): string {
  const amount = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  return amount.length <= 24 ? amount : ''
}

/** Keeps the largest foods, in their order, and adds up the rest as one. */
function groupSmallest(parts: MealPart[]): MealPart[] {
  if (parts.length <= MAX_PARTS) return parts
  const bySize = [...parts].sort((a, b) => b.calories - a.calories)
  const kept = new Set(bySize.slice(0, MAX_PARTS - 1))
  const rest = parts.filter((part) => !kept.has(part))
  return [...parts.filter((part) => kept.has(part)), { name: OTHER_DISHES, ...mealTotal(rest, []) }]
}

/** `1` is the part exactly as it was. `amount` can be a portion of a portion. */
export function scalePart(part: Nutrition, amount: number): Nutrition {
  if (amount === 1) {
    const { calories, protein, carbs, fat } = part
    return { calories, protein, carbs, fat }
  }
  return {
    calories: Math.round(part.calories * amount),
    protein: Math.round(part.protein * amount),
    carbs: Math.round(part.carbs * amount),
    fat: Math.round(part.fat * amount),
  }
}

/**
 * The meal's total. `whole` is how much of the meal was eaten, on top of the portion of
 * each part. Calories are the sum of the parts as shown, so the list always adds up;
 * the macros are not shown for each part, and are rounded once.
 */
export function mealTotal(
  parts: readonly MealPart[],
  portions: readonly Portion[],
  whole: Portion = 1
): Nutrition {
  const total: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0 }
  parts.forEach((part, i) => {
    const amount = whole * (portions[i] ?? 1)
    total.calories += scalePart(part, amount).calories
    total.protein += part.protein * amount
    total.carbs += part.carbs * amount
    total.fat += part.fat * amount
  })
  if (whole === 1 && portions.every((portion) => portion === 1)) return total
  const { calories, protein, carbs, fat } = total
  return { calories, protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat) }
}

/** Words that say how a food was made, or nothing at all, and not which food it is. */
const COMMON_WORDS = new Set(
  (
    'and with of the a an in on or side dish small large other assorted mixed fresh plain ' +
    'grilled fried boiled soft hard baked roasted steamed scrambled cooked raw sliced chopped ' +
    'hot cold green red white black brown yellow'
  ).split(' ')
)

/** The words that name a food, without their plural. */
const foodWords = (name: string) =>
  (name.toLowerCase().match(/\p{L}+/gu) ?? [])
    .map((word) => (word.length > 3 ? word.replace(/(?<=o|sh|ch|ss|x)es$|(?<!s)s$/, '') : word))
    .filter((word) => !COMMON_WORDS.has(word))

/**
 * A meal keeps its name when a food is left out, unless the name says that food. Then
 * it is called after the largest ones that are left.
 */
export function mealName(
  original: string,
  parts: readonly MealPart[],
  portions: readonly Portion[]
): string {
  const named = new Set(foodWords(original))
  const gone = parts.filter((_, i) => portions[i] === 0)
  if (!gone.some((part) => foodWords(part.name).some((word) => named.has(word)))) return original
  const left = parts
    .filter((_, i) => portions[i] !== 0)
    .sort((a, b) => b.calories - a.calories)
    .map((part) => part.name)
  const more = left.length - 2
  return (left.slice(0, 2).join(', ') + (more > 0 ? ` and ${more} more` : '')).slice(0, 200)
}
