import { describe, expect, it } from 'vitest'
import type { DietLogItem } from '@/app/actions/types'
import { frequentFoods } from '../frequent-foods'

const TODAY = '2026-12-21'
let id = 0
const food = (date: string, food_name: string, calories = 100, time = '18:00:00'): DietLogItem => ({
  id: `f${++id}`,
  food_name,
  calories,
  protein: 10,
  carbs: 20,
  fat: 5,
  logged_at: `${date}T${time}Z`,
})
/** Entries as Record's week holds them. */
const week = (...logs: DietLogItem[]) => {
  const days: Record<string, { dietLogs: DietLogItem[] }> = {}
  for (const log of logs) (days[log.logged_at.slice(0, 10)] ??= { dietLogs: [] }).dietLogs.push(log)
  return days
}
const NOON = 12 * 60
const names = (days: ReturnType<typeof week>, now = NOON) => frequentFoods(days, TODAY, now).map((f) => f.food_name)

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
      TODAY,
      NOON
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
    const foods = frequentFoods(week(...past, ...today, food(TODAY, 'Cake')), TODAY, NOON)
    expect(foods.map((f) => [f.food_name, f.calories])).toEqual([
      ['Oatmeal', 400],
      ['Coffee', 60],
    ])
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

describe('frequentFoods by the hour', () => {
  // Winter in Chicago is UTC-6: 13:30Z is 7:30 am, 18:30Z is 12:30 pm.
  const breakfast = '13:30:00'
  const lunch = '18:30:00'
  const days = week(
    food('2026-12-18', 'Coffee', 5, lunch),
    food('2026-12-19', 'Coffee', 5, lunch),
    food('2026-12-20', 'Coffee', 5, lunch),
    food('2026-12-17', 'Oatmeal', 400, breakfast),
    food('2026-12-18', 'Oatmeal', 400, breakfast),
    food('2026-12-19', 'Eggs', 150, breakfast),
    food('2026-12-20', 'Toast', 200, breakfast)
  )

  it.each([
    // Eggs and Toast tie, so the one eaten last leads.
    ['breakfast', 8 * 60, ['Oatmeal', 'Toast', 'Eggs', 'Coffee']],
    ['lunch', 12 * 60, ['Coffee', 'Oatmeal', 'Toast', 'Eggs']],
    // Nothing is eaten near 8 pm: most often first, as before.
    ['the evening', 20 * 60, ['Coffee', 'Oatmeal', 'Toast', 'Eggs']],
  ])('puts what is eaten near this hour first at %s', (_, now, expected) => {
    expect(names(days, now)).toEqual(expected)
  })

  it('counts late evening as near just after midnight', () => {
    const late = week(
      food('2026-12-18', 'Rice', 300, lunch),
      food('2026-12-19', 'Rice', 300, lunch),
      { ...food('2026-12-20', 'Milk'), logged_at: '2026-12-20T05:30:00Z' } // 11:30 pm
    )
    expect(names(late, 30)).toEqual(['Milk', 'Rice'])
    expect(names(late, 12 * 60)).toEqual(['Rice', 'Milk'])
  })

  it('does not take the noon of an entry added for an earlier day as its hour', () => {
    const soup = food('2026-12-20', 'Soup', 200, '18:00:00')
    const others = [food('2026-12-18', 'Toast', 200, breakfast), food('2026-12-19', 'Toast', 200, breakfast)]
    expect(names(week(soup, ...others), NOON)).toEqual(['Toast', 'Soup'])
    const eaten = { ...soup, logged_at: '2026-12-20T18:00:07Z' }
    expect(names(week(eaten, ...others), NOON)).toEqual(['Soup', 'Toast'])
  })

  it('brings a food of this hour into the five', () => {
    const many = ['2026-12-18', '2026-12-19'].flatMap((d) =>
      Array.from({ length: 5 }, (_, i) => food(d, `Food ${i}`, 100, lunch))
    )
    const all = week(...many, food('2026-12-17', 'Oatmeal', 400, breakfast))
    expect(names(all, 8 * 60)[0]).toBe('Oatmeal')
    expect(names(all, 13 * 60)).not.toContain('Oatmeal')
  })
})
