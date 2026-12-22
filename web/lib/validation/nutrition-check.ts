/**
 * Is an AI estimate believable enough to save without asking the user?
 *
 * Pure and shared: the meal photo uses it now, and Quick Log can use it for its
 * foods. It only reports; the caller decides what to do. Values a user typed
 * themselves are not held to it (see `dietLogInputSchema`).
 */

export interface Nutrition {
  calories: number
  protein: number
  carbs: number
  fat: number
}

export const NUTRITION_FIELDS = ['calories', 'protein', 'carbs', 'fat'] as const
export type NutritionField = (typeof NUTRITION_FIELDS)[number]

/** A field without a believable number, or calories that do not fit the macros. */
export type NutritionProblem = NutritionField | 'mismatch'

/** The most one logged meal can plausibly hold (same bounds as Quick Log's foods). */
export const NUTRITION_LIMITS: Readonly<Nutrition> = {
  calories: 5000,
  protein: 500,
  carbs: 1000,
  fat: 500,
}

/** A number, or text that is nothing but a number. `Number()` alone turns null, '' and [] into 0. */
function toNumber(value: unknown): number | null {
  if (typeof value === 'string' && value.trim() === '') return null
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * True when the calories cannot be explained by the macros (4/4/9 kcal per gram).
 *
 * Deliberately loose, because honest numbers differ too. Alcohol has calories
 * but no macros, so a drink may sit well above; fibre and sweeteners count as
 * carbs but give less energy, so a food may sit somewhat below.
 */
export function caloriesMismatch({ calories, protein, carbs, fat }: Nutrition): boolean {
  const fromMacros = 4 * protein + 4 * carbs + 9 * fat
  const gap = calories - fromMacros
  return gap > 0 ? gap > 200 && gap > 0.4 * calories : -gap > 60 && -gap > 0.35 * fromMacros
}

/**
 * Read calories and macros from an AI reply, rounded to whole numbers.
 *
 * `values` can always be shown in a form: a missing, non-numeric or negative
 * value is 0 there, and one that is far too high stays as it is, so the user
 * sees what is wrong. Save without asking only when `problems` is empty.
 */
export function checkNutrition(raw: Partial<Record<NutritionField, unknown>>): {
  values: Nutrition
  problems: NutritionProblem[]
} {
  const values: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0 }
  const problems: NutritionProblem[] = []
  for (const field of NUTRITION_FIELDS) {
    const n = toNumber(raw[field])
    if (n === null || n < 0 || n > NUTRITION_LIMITS[field]) problems.push(field)
    values[field] = Math.max(0, Math.round(n ?? 0))
  }
  // Pointless to compare while one of the numbers is known to be wrong.
  if (problems.length === 0 && caloriesMismatch(values)) problems.push('mismatch')
  return { values, problems }
}
