import { describe, expect, it } from 'vitest'
import { workoutSummary } from '@/lib/utils/workout-summary'

describe('workoutSummary', () => {
  it('joins only the parts that are set', () => {
    expect(workoutSummary({ duration_minutes: 20, calories_burned: 220, sets: null })).toBe('20 min · 220 kcal')
    expect(workoutSummary({ duration_minutes: 0, calories_burned: 42, sets: 1 })).toBe('42 kcal · 1 set')
    expect(workoutSummary({ duration_minutes: 45, calories_burned: 0, sets: 12 })).toBe('45 min · 12 sets')
  })
})
