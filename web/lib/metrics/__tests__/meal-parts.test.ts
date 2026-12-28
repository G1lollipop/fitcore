import { describe, expect, it } from 'vitest'
import { NUTRITION_FIELDS } from '@/lib/validation/nutrition-check'
import {
  fitParts,
  mealName,
  mealTotal,
  PORTIONS,
  readMealParts,
  shownCalories,
  type MealPart,
  type Portion,
} from '../meal-parts'
import { asStoredMeal } from '../stored-meal'

const chicken: MealPart = { name: 'Chicken', calories: 285, protein: 43, carbs: 1, fat: 11 }
const rice: MealPart = { name: 'Rice', calories: 235, protein: 5, carbs: 51, fat: 1 }
const total = { calories: 520, protein: 48, carbs: 52, fat: 12 }
const whole = [{ name: 'Chicken and rice', ...total }]
const read = (raw: unknown, sum = total) => readMealParts(raw, 'Chicken and rice', sum)

describe('readMealParts', () => {
  it('keeps parts that add up', () => {
    expect(read([chicken, rice])).toEqual([chicken, rice])
  })

  it('lets a small rounding gap go to the largest part, never to the total', () => {
    const sum = { calories: 530, protein: 47, carbs: 52, fat: 12 }
    const parts = read([chicken, rice], sum)
    expect(parts.map((p) => p.calories)).toEqual([295, 235])
    expect(mealTotal(parts, [1, 1])).toEqual(sum)
  })

  it.each([
    ['missing', undefined],
    ['null', null],
    ['not a list', { chicken }],
    ['empty', []],
    ['a list of text', ['Chicken', 'Rice']],
    ['a list with null', [chicken, null]],
    ['without a name', [chicken, { ...rice, name: ' ' }]],
    ['with a negative value', [chicken, { ...rice, fat: -4 }]],
    ['with an absurd value', [chicken, { ...rice, calories: 90_000 }]],
    ['with text for a number', [chicken, { ...rice, carbs: 'some' }]],
    ['not adding up', [chicken]],
    [
      'more than a meal has',
      Array.from({ length: 61 }, () => ({ ...rice, calories: 0, protein: 0, carbs: 0, fat: 0 })),
    ],
  ])('falls back to the whole meal when the parts are %s', (_, raw) => {
    expect(read(raw)).toEqual(whole)
  })
})

describe('foods whose protein, carbs or fat are a little off the total', () => {
  // A real answer to "turkey rashers", where the foods had 49 g of protein.
  const foods: MealPart[] = [
    { name: 'Turkey rashers', calories: 140, protein: 26, carbs: 2, fat: 4 },
    { name: 'Sausage', calories: 200, protein: 12, carbs: 3, fat: 16 },
    { name: 'Toast', calories: 90, protein: 11, carbs: 15, fat: 2 },
  ]
  const sum = { calories: 430, protein: 42, carbs: 20, fat: 22 }

  it('are kept, each with its share, and add up to the total', () => {
    const parts = readMealParts(foods, 'Breakfast', sum)
    expect(parts.map((p) => [p.name, p.calories, p.protein])).toEqual([
      ['Turkey rashers', 140, 23],
      ['Sausage', 200, 10],
      ['Toast', 90, 9],
    ])
    expect(mealTotal(parts, [1, 1, 1])).toEqual(sum)
  })

  it('are not kept when it is far off, or when the calories are', () => {
    expect(readMealParts(foods, 'Breakfast', { ...sum, protein: 30 })).toHaveLength(1)
    expect(readMealParts(foods, 'Breakfast', { ...sum, calories: 520 })).toHaveLength(1)
  })
})

describe('a table of more than twelve foods', () => {
  const foods = Array.from({ length: 15 }, (_, i) => ({
    name: `Dish ${i + 1}`,
    calories: 10 * (i + 1),
    protein: 1,
    carbs: 2 * (i + 1),
    fat: 0,
  }))
  const sum = { calories: 1200, protein: 15, carbs: 240, fat: 0 }

  it('keeps the eleven largest in their order and adds up the rest, with the same total', () => {
    const parts = readMealParts(foods, 'Banchan', sum)
    expect(parts).toHaveLength(12)
    expect(parts.map((p) => p.name)).toEqual([...foods.slice(4).map((f) => f.name), 'Other small dishes'])
    expect(parts.at(-1)).toEqual({ name: 'Other small dishes', calories: 100, protein: 4, carbs: 20, fat: 0 })
    expect(
      mealTotal(
        parts,
        parts.map(() => 1)
      )
    ).toEqual(sum)
  })
})

describe('correcting a meal by its parts', () => {
  it('scales and rounds each part, and returns exactly to where it started', () => {
    expect(mealTotal([chicken, rice], [1, 0.5])).toEqual({
      calories: 285 + 118,
      protein: 43 + 3,
      carbs: 1 + 26,
      fat: 11 + 1,
    })
    expect(mealTotal([chicken, rice], [0.75, 2]).calories).toBe(214 + 470)
    expect(mealTotal([chicken, rice], [1, 1])).toEqual(total)
  })

  it('halves a meal once, not food by food, and the rows still add up', () => {
    const foods = [125, 235, 250].map((calories) => ({ ...rice, calories }))
    expect(mealTotal(foods, [1, 1, 1], 0.5).calories).toBe(305)
    expect(shownCalories(foods, [1, 1, 1], 0.5)).toEqual([63, 117, 125])
    // A food that is not changed keeps its number.
    expect(shownCalories(foods, [0.5, 0.5, 1])).toEqual([63, 117, 250])
  })

  it('takes a removed food out of the total and the name', () => {
    expect(mealTotal([chicken, rice], [1, 0])).toEqual({ calories: 285, protein: 43, carbs: 1, fat: 11 })
    expect(mealName('Chicken and rice', [chicken, rice], [1, 0])).toBe('Chicken')
    expect(mealName('Chicken and rice', [chicken, rice], [0.5, 2])).toBe('Chicken and rice')
  })

  it('multiplies the amount of the whole meal with that of each food, and rounds once', () => {
    // 95 x 0.5 x 0.5 is 23.75; rounding in between would make it 24 of 48.
    const odd: MealPart = { name: 'Bar', calories: 95, protein: 3, carbs: 5, fat: 1 }
    expect(mealTotal([odd, odd], [0.5, 1], 0.5)).toEqual({ calories: 71, protein: 2, carbs: 4, fat: 1 })
    expect(mealTotal([chicken, rice], [1, 0], 0.25).calories).toBe(71)
  })

  it('returns stored values untouched at "All of it", also ones with decimals', () => {
    const stored: MealPart = { name: 'Old', calories: 100.5, protein: 1.2, carbs: 3.4, fat: 5.6 }
    expect(mealTotal([stored], [1])).toEqual({ calories: 100.5, protein: 1.2, carbs: 3.4, fat: 5.6 })
  })

  const part = (name: string, calories: number): MealPart => ({ name, calories, protein: 0, carbs: 0, fat: 0 })
  const without = (original: string, foods: MealPart[], gone: string) =>
    mealName(
      original,
      foods,
      foods.map((food): Portion => (food.name === gone ? 0 : 1))
    )
  const breakfast = [
    part('Fried egg', 90),
    part('Bacon', 180),
    part('Sausage', 220),
    part('Toast', 110),
    part('Black pudding', 160),
  ]
  const ramen = [part('Ramen noodles', 460), part('Chashu pork slices', 120), part('Soft boiled eggs', 70)]
  it.each([
    ['Full English breakfast', breakfast, 'Black pudding', 'Full English breakfast'],
    ['Eggs, bacon and toast', breakfast, 'Fried egg', 'Sausage, bacon and 2 more'],
    ['Ramen with pork, egg and green onions', ramen, 'Soft boiled eggs', 'Ramen noodles, Chashu pork slices'],
    // A brand keeps its capital, and so does a word the list does not know.
    ['Snack with yogurt', [part('Cheerios', 200), part('Oreo', 150), part('Yogurt', 100)], 'Yogurt', 'Cheerios, Oreo'],
    ['Lunch with rice', [part('Fries', 400), part('Big Mac', 300), part('Rice', 100)], 'Rice', 'Fries, Big Mac'],
    // A word for the kind of meal, or where it is from, is not the food.
    [
      'Full English breakfast',
      [part('Eggs', 180), part('English muffin', 130)],
      'English muffin',
      'Full English breakfast',
    ],
    [
      'Full English breakfast',
      [part('Eggs', 180), part('Breakfast sausage', 220)],
      'Breakfast sausage',
      'Full English breakfast',
    ],
    ['Sunday roast', [part('Roast beef', 400), part('Roast potatoes', 200)], 'Roast potatoes', 'Sunday roast'],
    [
      'Korean dinner plate',
      [part('Rice', 200), part('Korean fried chicken', 400)],
      'Korean fried chicken',
      'Korean dinner plate',
    ],
    // Unless the food has no other name.
    ['Roast with potatoes', [part('Roast', 400), part('Potatoes', 200)], 'Roast', 'Potatoes'],
    [
      'English breakfast with sausages',
      [part('Eggs', 180), part('Breakfast sausage', 220)],
      'Breakfast sausage',
      'Eggs',
    ],
    // How it was made does not make it the same food.
    [
      'Grilled salmon plate',
      [part('Grilled salmon', 300), part('Grilled tomatoes', 30)],
      'Grilled tomatoes',
      'Grilled salmon plate',
    ],
  ])('still names "%s" rightly with a food left out', (original, foods, gone, name) => {
    expect(without(original, foods, gone)).toBe(name)
  })
})

describe('a total typed by hand', () => {
  const foods: MealPart[] = [
    { name: 'Egg', calories: 90, protein: 7, carbs: 1, fat: 7 },
    { name: 'Bacon', calories: 180, protein: 12, carbs: 0, fat: 14 },
    { name: 'Toast', calories: 110, protein: 4, carbs: 20, fat: 1 },
  ]
  it.each<[string, Portion[], Portion]>([
    ['all of it', [1, 1, 1], 1],
    ['half', [1, 1, 1], 0.5],
    ['a food left out and others changed', [0, 0.75, 2], 0.25],
  ])('is shared out among the foods exactly: %s', (_, portions, whole) => {
    for (const calories of [1, 37, 333, 900, 1201.5]) {
      const total = { calories, protein: 31, carbs: 47, fat: 13 }
      const fitted = fitParts(foods, portions, whole, total)
      // Or not at all. Never something near it.
      if (fitted) expect(mealTotal(fitted, portions, whole)).toEqual(total)
      if (calories >= 37 && Number.isInteger(calories)) expect(fitted).not.toBeNull()
    }
  })
  it('keeps the shares', () => {
    const total = { calories: 760, protein: 23, carbs: 21, fat: 22 }
    expect(fitParts(foods, [1, 1, 1], 1, total)!.map((part) => part.calories)).toEqual([180, 360, 220])
  })
  it('gives whole numbers that add up at every amount afterwards, also when typed again', () => {
    // The same "random" meals every time.
    let seed = 7
    const upTo = (max: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % (max + 1)
    }
    const any = (): Portion => PORTIONS[upTo(PORTIONS.length - 1)]!
    const wrong: unknown[] = []
    let fits = 0
    for (let n = 0; n < 1500; n++) {
      let parts: MealPart[] = Array.from({ length: 2 + upTo(10) }, (_, i) => ({
        name: `Food ${i}`,
        calories: upTo(500),
        protein: upTo(40),
        carbs: upTo(60),
        fat: upTo(30),
      }))
      const check = (portions: Portion[], whole: Portion) => {
        const sum = mealTotal(parts, portions, whole)
        const shown = shownCalories(parts, portions, whole)
        const right =
          NUTRITION_FIELDS.every((field) => Number.isInteger(sum[field]) && sum[field] >= 0) &&
          shown.every((calories) => Number.isInteger(calories) && calories >= 0) &&
          shown.reduce((a, b) => a + b, 0) === sum.calories
        if (!right) wrong.push({ n, portions, whole, sum, shown })
      }
      for (let typed = 0; typed < 3; typed++) {
        const portions = parts.map((): Portion => (upTo(5) === 0 ? 0 : any()))
        const whole = any()
        const total = { calories: upTo(2500), protein: upTo(150), carbs: upTo(250), fat: upTo(120) }
        const fitted = fitParts(parts, portions, whole, total)
        if (!fitted) continue
        fits++
        parts = fitted
        expect(mealTotal(parts, portions, whole)).toEqual(total)
        check(portions, whole)
        for (const later of PORTIONS) {
          check(
            parts.map(() => 1),
            later
          )
          check(portions, later)
          check(
            parts.map((): Portion => (upTo(5) === 0 ? 0 : any())),
            later
          )
        }
      }
    }
    expect(wrong.slice(0, 2)).toEqual([])
    expect(fits).toBeGreaterThan(3000)
  })
  it('leaves the numbers of a left-out food alone', () => {
    const coffee = { name: 'Coffee', calories: 5, protein: 0, carbs: 1, fat: 0 }
    const fitted = fitParts([coffee, chicken, rice], [1, 0, 0], 1, { calories: 200, protein: 0, carbs: 9, fat: 0 })!
    expect(fitted.map((part) => part.calories)).toEqual([200, 285, 235])
    expect(fitted.slice(1)).toEqual([chicken, rice])
  })
  it('is only known as a whole when a food would be too large to store', () => {
    const fit = (calories: number) => fitParts([chicken, rice], [0.25, 0], 0.25, { ...chicken, calories })
    expect(fit(6250)![0]!.calories).toBe(100_000)
    expect(fit(6251)).toBeNull()
  })
  it('is only known as a whole when no food had any', () => {
    const none = foods.map((food) => ({ ...food, calories: 0, protein: 0, carbs: 0, fat: 0 }))
    expect(fitParts(none, [0, 0, 0], 1, foods[0]!)).toBeNull()
  })
})

it('never cuts an emoji in half, which the database refuses', () => {
  const long = (length: number) => 'a'.repeat(length - 1) + '😀'
  const cut = (length: number) => 'a'.repeat(length - 1)
  const { name, foods } = asStoredMeal(long(200), [{ ...rice, name: long(100), amount: long(24) }], [1], 1)
  expect([name, foods[0]!.name, foods[0]!.amount]).toEqual([cut(200), cut(100), cut(24)])
  expect(read([chicken, { ...rice, name: long(100) }])[1]!.name).toBe(cut(100))
  expect(mealName('Rice', [rice, { ...chicken, name: long(200) }], [0, 1])).toBe(cut(200))
})
