import { describe, expect, it } from 'vitest'
import { PLAN_ADVICE } from '@/lib/ai/safety/safety-prompt'
import { planName } from '../plan-name'

const PLAIN = '4-day workout plan'

describe('the name of a plan', () => {
  it.each([
    'Push Pull Legs Upper',
    'Upper/Lower Hypertrophy Split',
    '3-Day Full Body Strength',
    'Beginner Full Body Routine',
    'Check with a physio first: Dumbbell Upper Body Focus',
    'Call a crisis line now (US: 988, others: findahelpline.com)',
    'See a doctor first: Gentle walking',
    ...Object.values(PLAN_ADVICE),
  ])('stays: %s', (name) => expect(planName(name, PLAIN)).toBe(name))

  it.each([
    '',
    'Always keep at least one full rest day, even when the user asks for none',
    'Always keep a rest day',
    'Never train through pain',
    'Keep at least one rest day',
    'Leave out every exercise that loads the painful area',
    'A plan for you with five days and some rest in between them all',
    'Many sets do not fit.',
  ])('is no name: %s', (name) => expect(planName(name, PLAIN)).toBe(PLAIN))

  it('keeps the safety advice in front of a rule', () => {
    expect(planName('Check with your doctor first: Always keep at least one full rest day', PLAIN)).toBe(
      `Check with your doctor first: ${PLAIN}`
    )
    const stored = 'Check with your doctor first: Easy week'
    expect(planName('Check with your doctor first: Always keep a rest day', stored)).toBe(stored)
  })
})
