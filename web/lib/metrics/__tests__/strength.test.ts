import { describe, expect, it } from 'vitest'
import { buildStrength } from '@/lib/metrics/strength'
import type { StoredWorkout } from '@/lib/metrics/training-history'

const workout = (
  date: string,
  ...sets: [name: string, weight: number | null, reps: number | null][]
): StoredWorkout => ({
  date,
  logged_at: `${date}T18:00:00Z`,
  workout_set_logs: sets.map(([exercise_name, weight_kg, reps], i) => ({
    exercise_name,
    set_number: i + 1,
    weight_kg,
    reps,
  })),
})

describe('buildStrength', () => {
  it('takes the heaviest set of each day, oldest first, also under an old long name', () => {
    expect(
      buildStrength([
        workout('2026-12-15', ['Squat', 70, 5], ['Squat', 75, 3], ['Squat', 72.5, 4]),
        workout('2026-12-08', ['Squat 4 sets 6-8 reps 70kg', 70, 8]),
        workout('2026-12-15', ['Squat', 60, 12]),
      ])
    ).toEqual([
      {
        key: 'squat',
        name: 'Squat',
        unit: 'kg',
        points: [
          { date: '2026-12-08', value: 70 },
          { date: '2026-12-15', value: 75 },
        ],
      },
    ])
  })

  it('ignores attempts and sets with nothing entered', () => {
    expect(buildStrength([workout('2026-12-15', ['Squat', 200, 0], ['Squat', null, null])])).toEqual([])
  })

  it('uses reps only for an exercise that never had a weight', () => {
    const [pullUps, bench] = buildStrength([
      workout('2026-12-08', ['Bench', null, 20], ['Pull-ups', null, 8]),
      workout('2026-12-15', ['Pull-ups', null, 10], ['Pull-ups', 0, 9], ['Bench', 60, 8]),
    ]).sort((a, b) => b.name.localeCompare(a.name))
    expect(pullUps).toMatchObject({ unit: 'reps', points: [{ value: 8 }, { value: 10 }] })
    expect(bench).toMatchObject({ unit: 'kg', points: [{ date: '2026-12-15', value: 60 }] })
  })

  it('does not let one day with a weight hide a history of reps', () => {
    const reps = [
      workout('2026-12-01', ['Pull-ups', null, 8]),
      workout('2026-12-08', ['Pull-ups', null, 10]),
      workout('2026-12-15', ['Pull-ups', 10, 5]),
    ]
    expect(buildStrength(reps)).toMatchObject([{ unit: 'reps', points: [{ value: 8 }, { value: 10 }] }])
    // A second day with a weight makes a line of its own.
    expect(buildStrength([...reps, workout('2026-12-18', ['Pull-ups', 12.5, 5])])).toMatchObject([
      { unit: 'kg', points: [{ value: 10 }, { value: 12.5 }] },
    ])
  })

  it('lists the most recently trained exercise first', () => {
    const lines = buildStrength([
      workout('2026-12-01', ['Row', 60, 8]),
      workout('2026-12-15', ['Squat', 60, 8]),
      workout('2026-12-08', ['Bench', 60, 8]),
    ])
    expect(lines.map((line) => line.name)).toEqual(['Squat', 'Bench', 'Row'])
  })
})
