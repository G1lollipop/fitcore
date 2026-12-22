import { describe, expect, it } from 'vitest'
import { estimateSession } from '@/lib/metrics/workout-calories'

const session = (elapsedMinutes: number, setCount: number, weightKg: number | null = 80) =>
  estimateSession({ elapsedMinutes, setCount, weightKg })

describe('estimateSession', () => {
  it('is MET x weight x hours', () => {
    // 3.5 x 80 kg x 0.75 h. A bodyweight session counts like any other.
    expect(session(45, 12)).toEqual({ durationMinutes: 45, caloriesBurned: 210 })
    expect(session(45, 12, 60).caloriesBurned).toBe(158)
  })

  it.each([null, 0, -5, 19, 401, NaN])('assumes 70 kg for a weight of %s', (weight) => {
    expect(session(60, 20, weight).caloriesBurned).toBe(245)
  })

  it('credits no more time than the logged sets can account for', () => {
    expect(session(120, 4)).toEqual({ durationMinutes: 120, caloriesBurned: 140 }) // 30 minutes
    expect(session(45, 0).caloriesBurned).toBe(0)
  })

  it('takes a session left open for hours to have lasted as long as its sets', () => {
    expect(session(180, 12).durationMinutes).toBe(180)
    expect(session(181, 12)).toEqual({ durationMinutes: 70, caloriesBurned: 327 })
    expect(session(9 * 60, 0)).toEqual({ durationMinutes: 1, caloriesBurned: 0 })
  })

  it('stays under its cap whatever is sent', () => {
    expect(session(100_000, 20_000, 400)).toEqual({ durationMinutes: 120, caloriesBurned: 800 })
    expect(session(170, 60)).toEqual({ durationMinutes: 170, caloriesBurned: 560 })
    // A device clock ahead of the server's.
    expect(session(-30, 5)).toEqual({ durationMinutes: 1, caloriesBurned: 5 })
  })
})
