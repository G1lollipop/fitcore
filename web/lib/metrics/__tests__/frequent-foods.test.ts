import { describe, expect, it } from 'vitest'
import type { DietLogItem } from '@/app/actions/types'
import { frequentFoods } from '../frequent-foods'

const TODAY = '2026-12-21'
let id = 0
const food = (date: string, food_name: string, calories = 100, time = '18:00:00'): DietLogItem => ({
  id: `f${++id}`, food_name, calories, protein: 10, carbs: 20, fat: 5, logged_at: `${date}T${time}Z`,
})
/** Entries as Record's week holds them. */
const week = (...logs: DietLogItem[]) => {
  const days: Record<string, { dietLogs: DietLogItem[] }> = {}
  for (const log of logs) (days[log.logged_at.slice(0, 10)] ??= { dietLogs: [] }).dietLogs.push(log)
  return days
}
const names = (days: ReturnType<typeof week>) => frequentFoods(days, TODAY).map((f) => f.food_name)

describe('frequentFoods', () => {
  it('puts the food logged most often first, and of equals the one eaten last', () => {
    expect(
      names(
        week(
          food('2026-12-16', 'Soup'),
          food('2026-12-17', 'Oatmeal'),
          food('2026-12-18', 'Oatmeal'),
          food('2026-12-19', 'Rice'),
          food('2026-12-20', 'Toast')
        )
      )
    ).toEqual(['Oatmeal', 'Toast', 'Rice', 'Soup'])
  })

  it('counts spellings that differ in case, spacing or width as one food, with the latest values', () => {
    const foods = frequentFoods(
      week(
        food('2026-12-20', '  greek  YOGURT ', 180),
        food('2026-12-18', 'Greek yogurt', 150),
        food('2026-12-19', 'Ｇreek yogurt', 160)
      ),
      TODAY
    )
    expect(foods).toEqual([
      { key: 'greek yogurt', food_name: 'greek  YOGURT', calories: 180, protein: 10, carbs: 20, fat: 5 },
    ])
  })

  it("takes values from today's entries, but not the order", () => {
    const past = [
      food('2026-12-19', 'Oatmeal', 400),
      food('2026-12-20', 'Oatmeal', 400),
      food('2026-12-20', 'Coffee', 5),
    ]
    const today = [1, 2, 3].map((n) => food(TODAY, 'Coffee', 60, `1${n}:00:00`))
    const foods = frequentFoods(week(...past, ...today, food(TODAY, 'Cake')), TODAY)
    expect(foods.map((f) => [f.food_name, f.calories])).toEqual([['Oatmeal', 400], ['Coffee', 60]])
  })

  it('offers nothing before three entries on earlier days', () => {
    const two = [food('2026-12-19', 'Rice'), food('2026-12-20', 'Rice')]
    expect(names(week())).toEqual([])
    expect(names(week(...two, food(TODAY, 'Rice'), food(TODAY, 'Soup')))).toEqual([])
    expect(names(week(...two, food('2026-12-18', 'Soup')))).toEqual(['Rice', 'Soup'])
  })

  it('offers at most five, and skips entries still being parsed or without a name', () => {
    const many = Array.from({ length: 8 }, (_, i) => food('2026-12-20', `Food ${i}`))
    expect(names(week(...many))).toHaveLength(5)
    const unusable = [{ ...food('2026-12-20', 'Soup'), pending: true }, food('2026-12-20', '  ')]
    expect(names(week(...unusable, ...many.slice(0, 2)))).toEqual([])
  })

  it('keeps names in any script apart', () => {
    const days = ['2026-12-18', '2026-12-19'].flatMap((d) => [food(d, '番茄炒蛋'), food(d, 'شوربة عدس')])
    expect(names(week(...days)).sort()).toEqual(['番茄炒蛋', 'شوربة عدس'].sort())
  })
})
