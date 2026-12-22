import { describe, expect, it } from 'vitest'
import { mealName, mealTotal, readMealParts, type MealPart } from '../meal-parts'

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
    ['far too many', Array.from({ length: 13 }, () => rice)],
  ])('falls back to the whole meal when the parts are %s', (_, raw) => {
    expect(read(raw)).toEqual(whole)
  })
})

describe('correcting a meal by its parts', () => {
  it('scales and rounds each part, and returns exactly to where it started', () => {
    expect(mealTotal([chicken, rice], [1, 0.5])).toEqual({
      calories: 285 + 118, protein: 43 + 3, carbs: 1 + 26, fat: 11 + 1,
    })
    expect(mealTotal([chicken, rice], [1.5, 2]).calories).toBe(428 + 470)
    expect(mealTotal([chicken, rice], [1, 1])).toEqual(total)
  })

  it('takes a removed food out of the total and the name', () => {
    expect(mealTotal([chicken, rice], [1, 0])).toEqual({ calories: 285, protein: 43, carbs: 1, fat: 11 })
    expect(mealName('Chicken and rice', [chicken, rice], [1, 0])).toBe('Chicken')
    expect(mealName('Chicken and rice', [chicken, rice], [0.5, 2])).toBe('Chicken and rice')
  })
})
