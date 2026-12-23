import { mealTotal, type MealPart, type Portion } from '@/lib/metrics/meal-parts'
import { cutText } from '@/lib/utils/cut-text'
import { NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

/**
 * The foods of a photographed meal, as `food_logs.meal` keeps them. The entry's own numbers
 * are the truth: they can be edited without this, and then the foods are fitted to them
 * (`fitParts`) when the meal is opened.
 */
export interface StoredMeal {
  /** The meal's name while every food is in it. */
  name: string
  /** How much of the whole meal was eaten, on top of each food's own portion. */
  portion: Exclude<Portion, 0>
  foods: (MealPart & { portion: Portion })[]
}

export function asStoredMeal(
  name: string,
  parts: readonly MealPart[],
  portions: readonly Portion[],
  whole: Portion
): StoredMeal {
  return {
    name: cutText(name, 200),
    portion: whole || 1,
    foods: parts.map(({ name, amount, calories, protein, carbs, fat }, i) => ({
      name: cutText(name, 100),
      ...(amount && { amount: cutText(amount, 24) }),
      calories,
      protein,
      carbs,
      fat,
      portion: portions[i] ?? 1,
    })),
  }
}

export const partsOf = ({ foods }: StoredMeal): MealPart[] =>
  foods.map(({ portion: _, ...part }) => part)

export const amountsOf = ({ portion, foods }: StoredMeal) => ({
  whole: portion as Portion,
  portions: foods.map((food) => food.portion),
})

/** Whether the foods add up to the entry's own numbers, so that nobody has typed others since. */
export function addsUpTo(meal: StoredMeal, entry: Nutrition): boolean {
  const { whole, portions } = amountsOf(meal)
  const total = mealTotal(partsOf(meal), portions, whole)
  return NUTRITION_FIELDS.every((field) => total[field] === entry[field])
}
