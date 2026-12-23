import { cutText } from '@/lib/utils/cut-text'
import { checkNutrition, NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

/**
 * The separate foods in one photographed meal. The meal is stored as one entry, and its
 * parts with it (`stored-meal.ts`), to correct that entry's total.
 */
export interface MealPart extends Nutrition {
  name: string
  /** As people say it: "1 bowl", "2 slices". Only shown, never calculated with. */
  amount?: string
}

/** How much was eaten, against what is written down. */
export const PORTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const
/** `0`: the part was removed. */
export type Portion = 0 | (typeof PORTIONS)[number]

/** The largest number a stored meal can hold, for each food. */
export const MAX_STORED_NUMBER = 100_000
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
    parts.push({ name: cutText(item.name.trim(), 100), ...values, ...(amount && { amount }) })
  }

  for (const field of NUTRITION_FIELDS) {
    const sum = parts.reduce((sum, part) => sum + part[field], 0)
    let gap = total[field] - sum
    // Rounding, not a different meal.
    if (Math.abs(gap) > Math.max(field === 'calories' ? 25 : 5, 0.1 * total[field])) {
      // Models add up badly. Each food only shows its calories, so a macro that is a little
      // further off is shared out, and the list is not lost for it.
      if (field === 'calories' || Math.abs(gap) > 0.25 * total[field]) return whole
      for (const part of parts) part[field] = Math.round((part[field] * total[field]) / sum)
      gap = total[field] - parts.reduce((sum, part) => sum + part[field], 0)
    }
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

/** A food's calories, as its row shows them. */
export const caloriesOf = (part: Nutrition, amount: number) => Math.round(part.calories * amount)

/**
 * The meal's total. `whole` is how much of the meal was eaten, on top of the portion of
 * each part. Calories are the sum of the parts as shown, so the list always adds up;
 * the macros are not shown for each part, and are rounded once. Always whole numbers, as
 * the database only takes those: after `fitParts` a part can have a fraction.
 */
export function mealTotal(
  parts: readonly MealPart[],
  portions: readonly Portion[],
  whole: Portion = 1
): Nutrition {
  // An entry of its own that is not changed is exactly what is stored.
  const [only] = parts
  if (only && parts.length === 1 && whole === 1 && (portions[0] ?? 1) === 1)
    return scalePart(only, 1)
  const total: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0 }
  parts.forEach((part, i) => {
    const amount = whole * (portions[i] ?? 1)
    total.calories += caloriesOf(part, amount)
    total.protein += part.protein * amount
    total.carbs += part.carbs * amount
    total.fat += part.fat * amount
  })
  const { calories, protein, carbs, fat } = total
  return { calories, protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat) }
}

/**
 * The parts for a total that was typed by hand: each keeps its share, and with the same
 * amounts they add up to it exactly. A food that is left out is not in the total and keeps
 * its own numbers. `null` when that cannot be, for example when nothing
 * had any calories, or a food would be too large to store: then only the meal as a whole is known.
 */
export function fitParts(
  parts: readonly MealPart[],
  portions: readonly Portion[],
  whole: Portion,
  total: Nutrition
): MealPart[] | null {
  const amounts = parts.map((_, i) => whole * (portions[i] ?? 1))
  const eaten = parts.map((_, i) => i).filter((i) => amounts[i]! > 0)
  if (eaten.length === 0) return null
  const fitted = parts.map((part) => ({ ...part }))
  const largest = eaten.reduce((a, b) => (parts[b]!.calories > parts[a]!.calories ? b : a))
  for (const field of NUTRITION_FIELDS) {
    const before = eaten.reduce((sum, i) => sum + parts[i]![field] * amounts[i]!, 0)
    const factor = before > 0 ? total[field] / before : 0
    const shares = eaten.map((i) => Math.round(parts[i]![field] * amounts[i]! * factor))
    const gap = total[field] - shares.reduce((sum, share) => sum + share, 0)
    eaten.forEach((i, n) => {
      const share = shares[n]! + (i === largest ? gap : 0)
      fitted[i]![field] = share / amounts[i]!
    })
    if (fitted[largest]![field] < 0) return null
    if (eaten.some((i) => fitted[i]![field] > MAX_STORED_NUMBER)) return null
  }
  const sum = mealTotal(fitted, portions, whole)
  return NUTRITION_FIELDS.every((field) => sum[field] === total[field]) ? fitted : null
}

/** Words that say how a food was made, where it is from or which meal it is, not which food. */
const DESCRIBING_WORDS = new Set(
  (
    'and with of the a an in on or for side dish small large full half other assorted mixed ' +
    'fresh plain homemade traditional classic style spicy sweet crispy creamy ' +
    'plate platter bowl set slice piece strip portion ' +
    'grilled fried boiled soft hard baked roast roasted steamed scrambled poached smoked ' +
    'toasted cooked raw sliced chopped shredded ' +
    'hot cold green red white black brown yellow ' +
    'meal breakfast brunch lunch dinner supper snack sunday ' +
    'english british irish scottish american french italian greek spanish german turkish ' +
    'mexican korean japanese chinese thai vietnamese indian mediterranean asian'
  ).split(' ')
)

/** The words of a name, without their plural. */
const wordsOf = (name: string) =>
  (name.toLowerCase().match(/\p{L}+/gu) ?? []).map((word) =>
    word.length > 3 ? word.replace(/(?<=o|sh|ch|ss|x)es$|(?<!s)s$/, '') : word
  )

/** Whether the meal's name says this food. "Breakfast sausage" is not in "English breakfast". */
function isNamed(meal: string, food: string): boolean {
  const named = new Set(wordsOf(meal))
  const words = wordsOf(food)
  const telling = words.filter((word) => !DESCRIBING_WORDS.has(word))
  if (telling.length > 0) return telling.some((word) => named.has(word))
  // Nothing else to go by, as with a "Roast".
  return words.length > 0 && words.every((word) => named.has(word))
}

/**
 * A meal keeps its name when a food is left out, unless the name says that food. Then
 * it is called after the largest ones that are left.
 */
export function mealName(
  original: string,
  parts: readonly MealPart[],
  portions: readonly Portion[]
): string {
  const gone = parts.filter((_, i) => portions[i] === 0)
  if (!gone.some((part) => isNamed(original, part.name))) return original
  const left = parts
    .filter((_, i) => portions[i] !== 0)
    .sort((a, b) => b.calories - a.calories)
    .map((part) => part.name)
  const more = left.length - 2
  return cutText(left.slice(0, 2).join(', ') + (more > 0 ? ` and ${more} more` : ''), 200)
}
