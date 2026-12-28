import { describe, expect, it } from 'vitest'
import { ActionError } from '@/lib/errors'
import { en } from '../dictionaries/en'

/** Every plain string in the dictionary, with where it is. */
function strings(value: unknown, path = 'en'): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, child]) => strings(child, `${path}.${key}`))
}

describe('the wording of the app', () => {
  it('never tells the user about keys, parsing, records or parameters', () => {
    const technical = strings(en).filter(
      ([, text]) =>
        /API key|configuration|\bpars(e|ing)\b|parameters|\brecord (ID|not)|the record\b|Validation/i.test(text) &&
        // The microphone-style label while a line is being read; see the PR's list of matters of taste.
        text !== en.logForm.quick.parsing
    )
    expect(technical).toEqual([])
  })

  it('does not send the user to a Retry button that the same words appear without', () => {
    expect(strings(en.errors).filter(([, text]) => /\btap retry\b/i.test(text))).toEqual([])
  })

  it('has words for every error code', () => {
    expect(Object.keys(ActionError).filter((code) => !en.errors[code])).toEqual([])
  })

  it('counts one as one', () => {
    const { quick } = en.logForm
    expect(en.dashboard.todayPlan.exercisesN(1)).toBe('1 exercise')
    expect(en.dashboard.todayPlan.exercisesN(2)).toBe('2 exercises')
    expect([quick.summaryFood(1, 90), quick.summaryWorkout(1, 90)]).toEqual([
      '1 food (+90 kcal)',
      '1 workout (−90 kcal)',
    ])
    expect([quick.summaryFood(2, 90), quick.summaryWorkout(2, 90)]).toEqual([
      '2 foods (+90 kcal)',
      '2 workouts (−90 kcal)',
    ])
    expect(en.plans.ai.generatedDesc('Push', 1)).toBe('Push · 1 day a week, set as current plan')
    expect(en.plans.ai.generatedDesc('Push', 3)).toBe('Push · 3 days a week, set as current plan')
  })
})
