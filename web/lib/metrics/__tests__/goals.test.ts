import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NUTRITION_GOALS,
  defaultGoalColumns,
  goalsFromSettings,
  toUserGoals,
} from '../goals'

describe('shared nutrition goals helpers', () => {
  it('exposes the canonical 2500/150/300/80 defaults', () => {
    expect(DEFAULT_NUTRITION_GOALS).toEqual({
      calories: 2500,
      protein: 150,
      carbs: 300,
      fat: 80,
    })
    expect(defaultGoalColumns()).toEqual({
      target_calories: 2500,
      target_protein: 150,
      target_carbs: 300,
      target_fat: 80,
    })
  })

  it('falls back on missing values and zero calories while preserving zero macro targets', () => {
    expect(goalsFromSettings(null)).toEqual(DEFAULT_NUTRITION_GOALS)
    expect(goalsFromSettings(undefined)).toEqual(DEFAULT_NUTRITION_GOALS)
    expect(
      goalsFromSettings({
        target_calories: 0,
        target_protein: 0,
        target_carbs: 0,
        target_fat: 0,
      })
    ).toEqual({
      calories: 2500,
      protein: 0,
      carbs: 0,
      fat: 0,
    })
    expect(
      goalsFromSettings({
        target_calories: 2200,
        target_protein: 0,
        target_carbs: 0,
        target_fat: 0,
      })
    ).toEqual({
      calories: 2200,
      protein: 0,
      carbs: 0,
      fat: 0,
    })
    expect(
      goalsFromSettings({
        target_calories: 1900,
        target_protein: 160,
        target_carbs: null,
        target_fat: undefined,
      })
    ).toEqual({
      calories: 1900,
      protein: 160,
      carbs: 300,
      fat: 80,
    })
    expect(
      goalsFromSettings({
        target_calories: 2100,
        target_protein: 0,
        target_carbs: null,
        target_fat: 55,
      })
    ).toEqual({
      calories: 2100,
      protein: 0,
      carbs: 300,
      fat: 55,
    })
  })

  it('converts NutritionGoals into UserGoals column shape', () => {
    expect(toUserGoals({ calories: 2200, protein: 170, carbs: 240, fat: 70 })).toEqual({
      target_calories: 2200,
      target_protein: 170,
      target_carbs: 240,
      target_fat: 70,
    })
  })
})
