import { describe, expect, it } from 'vitest'
import { checkNutrition } from '../nutrition-check'

const check = (calories: unknown, protein: unknown, carbs: unknown, fat: unknown) =>
  checkNutrition({ calories, protein, carbs, fat })

describe('checkNutrition', () => {
  it('accepts believable values and rounds them', () => {
    expect(check(519.6, 30.2, '50', 15)).toEqual({
      values: { calories: 520, protein: 30, carbs: 50, fat: 15 },
      problems: [],
    })
  })

  it.each([
    ['water', 0, 0, 0, 0],
    ['black coffee', 5, 0, 1, 0],
    ['a pint of beer (alcohol has no macros)', 215, 2, 18, 0],
    ['a cocktail', 280, 0, 25, 0],
    ['beans (fibre counts as carbs)', 540, 36, 100, 2],
    ['a low-carb bar (sweetener)', 200, 20, 25, 9],
    ['a very large meal', 3200, 150, 300, 155],
  ])('does not question %s', (_, ...values) => {
    expect(check(...(values as [number, number, number, number])).problems).toEqual([])
  })

  it.each([
    ['negative', -200, 0],
    ['missing', undefined, 0],
    ['null', null, 0],
    ['empty text', ' ', 0],
    ['a list', [], 0],
    ['text', 'about 500', 0],
    ['not finite', Infinity, 0],
    ['absurd', 52_000, 52_000],
  ])('reports calories that are %s, with a value a form can show', (_, calories, shown) => {
    const { values, problems } = check(calories, 30, 50, 15)
    expect(problems).toEqual(['calories'])
    expect(values.calories).toBe(shown)
  })

  it('names every bad field', () => {
    expect(check(500, -1, 'x', 900).problems).toEqual(['protein', 'carbs', 'fat'])
  })

  it.each([
    ['far too many calories', 1800, 30, 50, 15],
    ['far too few', 90, 30, 50, 15],
    ['none at all', 0, 30, 0, 0],
  ])('reports calories that do not match the macros: %s', (_, ...values) => {
    expect(check(...(values as [number, number, number, number])).problems).toEqual(['mismatch'])
  })
})
