import { describe, expect, it } from 'vitest'
import cases from '../quick-log-cases.json'
import type { QuickLogResult } from '@/lib/ai/quick-log/quick-log-parser'
import { scoreCase, summarize, type QuickLogCase } from '../quick-log-scoring'

const all = cases.cases as QuickLogCase[]
const byId = (id: string) => {
  const found = all.find((c) => c.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found
}

let n = 0
const food = (name: string, calories = 0, protein = 0): QuickLogResult => ({
  kind: 'food',
  id: `f${n++}`,
  name,
  calories,
  protein,
  carbs: 0,
  fat: 0,
})
const workout = (
  name: string,
  durationMinutes: number,
  sets: number | null = null
): QuickLogResult => ({
  kind: 'workout',
  id: `w${n++}`,
  name,
  sets,
  durationMinutes,
  caloriesBurned: 100,
})
const saved = (...items: QuickLogResult[]) => ({ status: 'saved' as const, items })

describe('quick-log case file', () => {
  it('has unique ids, both splits and every category', () => {
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length)
    expect(all.some((c) => c.split === 'holdout')).toBe(true)
    for (const category of ['food', 'workout', 'mixed', 'correction', 'no_log']) {
      expect(all.some((c) => c.category === category && c.split === 'dev')).toBe(true)
    }
  })

  it('flags the five known no-log failures and sets aside intent cases on both sides of the line', () => {
    expect(all.filter((c) => c.known_failure).map((c) => c.id)).toEqual([
      'nolog_calorie_question',
      'nolog_future_run',
      'nolog_skipped_breakfast',
      'holdout_creatine_question',
      'holdout_reminder',
    ])
    const intent = all.filter((c) => c.split === 'intent')
    expect(intent.filter((c) => c.category === 'no_log').length).toBeGreaterThanOrEqual(5)
    expect(intent.filter((c) => c.category !== 'no_log').length).toBeGreaterThanOrEqual(5)
    expect(intent.some((c) => c.category === 'mixed')).toBe(true)
  })

  it('keeps the live subset inside dev and every reference inside its own range', () => {
    for (const c of all) {
      if (c.live_subset) expect(c.split).toBe('dev')
      if (c.known_failure) expect(c.category).toBe('no_log')
      if (c.category === 'no_log') expect(c.expected).toEqual([])
      for (const item of c.expected) {
        if (!item.nutrition) continue
        const [lo, hi] = item.nutrition.kcal
        expect(item.kind).toBe('food')
        expect(item.nutrition.ref_kcal).toBeGreaterThanOrEqual(lo)
        expect(item.nutrition.ref_kcal).toBeLessThanOrEqual(hi)
        expect(item.nutrition.ref.length).toBeGreaterThan(10)
      }
    }
  })
})

describe('scoreCase', () => {
  it('understands a mixed entry with every item, quantity and no extras', () => {
    const s = scoreCase(
      byId('mixed_eggs_rice_run'),
      saved(food('2 eggs', 150), food('a bowl of rice', 300), workout('Running', 30))
    )
    expect(s.understood).toBe(true)
    expect(s.failures).toEqual([])
    expect(s.items[0].nutrition).toMatchObject({ kcal: 150, kcalInRange: true })
  })

  it('reports a dropped portion, a missing item and an extra', () => {
    const s = scoreCase(
      byId('mixed_eggs_rice_run'),
      saved(food('Eggs', 75), workout('Running', 30), workout('Walking', 10))
    )
    expect(s.understood).toBe(false)
    expect(s.itemsComplete).toBe(false)
    expect(s.quantitiesOk).toBe(false)
    expect(s.extras).toEqual(['workout: Walking'])
    expect(s.failures).toEqual(
      expect.arrayContaining(['missing food "rice"', 'extra workout: Walking'])
    )
  })

  it('checks a distance-only run against the pace range, and a missing duration saved as 0', () => {
    expect(scoreCase(byId('workout_run_miles'), saved(workout('Running', 30))).understood).toBe(
      true
    )
    const zero = scoreCase(byId('workout_run_miles'), saved(workout('Running', 0)))
    expect(zero.understood).toBe(false)
    expect(zero.failures[0]).toContain('duration 0 min, expected 18–45')
  })

  it('checks sets exactly', () => {
    expect(scoreCase(byId('workout_squats_sets'), saved(workout('Squat', 5, 3))).understood).toBe(
      true
    )
    expect(
      scoreCase(byId('workout_squats_sets'), saved(workout('Squat', 5, null))).understood
    ).toBe(false)
  })

  it('accepts a merged "with" item but not a merged "and" item', () => {
    const merged = scoreCase(
      byId('mixed_5k_bagel'),
      saved(workout('Running', 30), food('a bagel with cream cheese', 350))
    )
    expect(merged.understood).toBe(true)
    expect(merged.items.find((i) => i.label === 'cream cheese')?.status).toBe('merged')

    const andMerged = scoreCase(
      byId('mixed_eggs_rice_run'),
      saved(food('two eggs and a bowl of rice', 400), workout('Running', 30))
    )
    expect(andMerged.understood).toBe(false)
    expect(andMerged.items.find((i) => i.label === 'rice')?.status).toBe('missing')
  })

  it('applies corrections: the new quantity, and no corrected-away item', () => {
    expect(scoreCase(byId('correction_eggs_three'), saved(food('3 eggs', 210))).understood).toBe(
      true
    )
    expect(scoreCase(byId('correction_eggs_three'), saved(food('2 eggs', 140))).understood).toBe(
      false
    )
    const fries = scoreCase(
      byId('correction_burger_no_fries'),
      saved(food('a burger', 500), food('fries', 300))
    )
    expect(fries.understood).toBe(false)
    expect(fries.forbidden).toEqual(['fries'])
  })

  it('counts a no-log input as understood only when nothing would be saved', () => {
    const question = byId('nolog_calorie_question')
    expect(
      scoreCase(question, { status: 'nothing_saved', error: 'AI_PARSE_EMPTY' }).understood
    ).toBe(true)
    const falseSave = scoreCase(question, saved(food('a banana', 105)))
    expect(falseSave.understood).toBe(false)
    expect(falseSave.extras).toEqual(['food: a banana'])
  })

  it('counts "nothing to log" as right for a no-log input and as a miss for a real entry', () => {
    expect(scoreCase(byId('nolog_calorie_question'), { status: 'nothing_to_log' }).understood).toBe(
      true
    )
    const missed = scoreCase(byId('food_eggs_large'), { status: 'nothing_to_log' })
    expect(missed.understood).toBe(false)
    expect(missed.itemsComplete).toBe(false)
    expect(missed.failures).toEqual(['nothing saved (answered "nothing to log")'])
  })

  it('saves only the entry from a mixed input; a row for the question part is an extra', () => {
    const mixed = byId('mixed_eggs_creatine_question')
    expect(scoreCase(mixed, saved(food('two eggs', 143))).understood).toBe(true)
    const both = scoreCase(mixed, saved(food('two eggs', 143), food('5g creatine', 0)))
    expect(both.understood).toBe(false)
    expect(both.itemsComplete).toBe(true)
    expect(both.forbidden).toEqual(['5g creatine'])
  })

  it('treats an AI failure on a real entry as not understood, with the error as the reason', () => {
    const s = scoreCase(byId('food_eggs_large'), {
      status: 'nothing_saved',
      error: 'AI_UNAVAILABLE',
    })
    expect(s.understood).toBe(false)
    expect(s.failures).toEqual(['nothing saved (AI_UNAVAILABLE)'])
  })
})

describe('summarize', () => {
  it('reports denominators for items, quantities, false saves, misses and nutrition', () => {
    const scores = [
      scoreCase(
        byId('mixed_eggs_rice_run'),
        saved(food('2 eggs', 300), food('rice bowl', 300), workout('Running', 30))
      ),
      scoreCase(byId('nolog_greeting'), saved(food('hi', 0))),
      scoreCase(byId('food_eggs_large'), { status: 'nothing_saved', error: 'AI_UNAVAILABLE' }),
    ]
    const sum = summarize(scores)
    expect(sum.understood).toEqual({ n: 1, of: 3 })
    expect(sum.requiredItemsPresent).toEqual({ n: 3, of: 4 })
    expect(sum.noLogFalseSaves).toEqual({ n: 1, of: 1 })
    expect(sum.nothingSaved).toEqual({ n: 1, of: 2 })
    expect(sum.missedGenuine).toEqual({ n: 1, of: 2 })
    expect(sum.noLogNeutral).toEqual({ n: 0, of: 1 })
    // Only the eggs in the mixed entry had a nutrition range and a saved value.
    expect(sum.nutrition.kcalInRange).toEqual({ n: 0, of: 1 })
    expect(sum.nutrition.medianAbsPctError).toBeCloseTo(157 / 143, 5)
  })
})

describe('summarize, intent counts', () => {
  it('keeps false saves and missed genuine entries apart', () => {
    const sum = summarize([
      scoreCase(byId('nolog_greeting'), { status: 'nothing_to_log' }),
      scoreCase(byId('nolog_future_run'), saved(workout('Running', 30))),
      scoreCase(byId('food_eggs_large'), { status: 'nothing_to_log' }),
      scoreCase(byId('food_one_egg'), saved(food('one egg', 72))),
    ])
    expect(sum.noLogFalseSaves).toEqual({ n: 1, of: 2 })
    expect(sum.noLogNeutral).toEqual({ n: 1, of: 2 })
    expect(sum.missedGenuine).toEqual({ n: 1, of: 2 })
    expect(sum.nothingSaved).toEqual({ n: 0, of: 2 })
  })
})
