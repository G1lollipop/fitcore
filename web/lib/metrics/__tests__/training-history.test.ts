import { describe, expect, it } from 'vitest'
import {
  buildExerciseHistory,
  describeSets,
  exerciseKey,
  isBestYet,
  plainExerciseName,
  type StoredWorkout,
} from '../training-history'

const workout = (
  date: string,
  sets: [name: string, weight: number | null, reps: number | null][],
  logged_at = `${date}T18:00:00Z`
): StoredWorkout => ({
  date,
  logged_at,
  workout_set_logs: sets.map(([exercise_name, weight_kg, reps], i) => ({
    exercise_name,
    set_number: i + 1,
    weight_kg,
    reps,
  })),
})

describe('exercise names', () => {
  it.each([
    'Bench Press 4 sets 6-8 reps 70kg',
    'Bench Press 3 sets 5 reps 72.5kg',
    'Bench Press 5 sets',
    'Bench Press 5 sets 60kg',
  ])('reads the plain name out of the long form old workouts were saved under: %s', (saved) => {
    expect(plainExerciseName(saved)).toBe('Bench Press')
    expect(exerciseKey(saved)).toBe(exerciseKey('bench  press '))
  })

  it.each([
    ['Bench Press', 'Incline Bench Press'],
    ['Bench Press', 'Bench Press Close Grip'],
    ['Kettlebell Swing 24kg', 'Kettlebell Swing 16kg'],
    ['Kettlebell Swing 24kg', 'Kettlebell Swing'],
    ['Squat', 'Squats'],
    ['21s Curl', 'Curl'],
  ])('keeps %s and %s apart', (a, b) => {
    expect(exerciseKey(a)).not.toBe(exerciseKey(b))
  })

  it('leaves a name alone that is nothing but sets and reps', () => {
    expect(plainExerciseName('3 sets 10 reps')).toBe('3 sets 10 reps')
  })
})

describe('buildExerciseHistory', () => {
  it('takes the last workout that had the exercise, whatever order the rows come in', () => {
    const [bench, ...rest] = buildExerciseHistory(
      ['Bench Press', 'Never Done'],
      [
        workout('2026-12-01', [['Bench Press', 80, 5]]),
        workout('2026-12-15', [
          ['Bench Press 4 sets 6-8 reps 70kg', 70, 8],
          ['Squat', 100, 5],
          ['bench press', 70, 7],
        ]),
        workout('2026-12-18', [['Incline Bench Press', 50, 10]]),
      ],
      true
    )
    expect(rest).toEqual([])
    expect(bench).toMatchObject({
      lastDate: '2026-12-15',
      lastSets: [
        { weightKg: 70, reps: 8 },
        { weightKg: 70, reps: 7 },
      ],
    })
    expect(bench!.bests).toEqual([
      { weightKg: 70, reps: 8 },
      { weightKg: 80, reps: 5 },
    ])
  })

  it('takes the later of two workouts on one day', () => {
    const [squat] = buildExerciseHistory(
      ['Squat'],
      [
        workout('2026-12-15', [['Squat', 90, 5]], '2026-12-15T14:00:00Z'),
        workout('2026-12-15', [['Squat', 95, 5]], '2026-12-15T23:00:00Z'),
      ],
      true
    )
    expect(squat!.lastSets).toEqual([{ weightKg: 95, reps: 5 }])
  })

  it('has no bests to compare with when not everything was read', () => {
    const [squat] = buildExerciseHistory(['Squat'], [workout('2026-12-15', [['Squat', 90, 5]])], false)
    expect(squat!.bests).toBeNull()
  })

  it('keeps reps nobody entered unknown, in either order', () => {
    for (const reps of [
      [null, 5],
      [5, null],
    ]) {
      const [squat] = buildExerciseHistory(
        ['Squat'],
        [
          workout(
            '2026-12-15',
            reps.map((r) => ['Squat', 90, r])
          ),
        ],
        true
      )
      expect(squat!.bests).toEqual([{ weightKg: 90, reps: null }])
    }
  })
})

describe('isBestYet', () => {
  const before = [
    { weightKg: 70, reps: 8 },
    { weightKg: 80, reps: 3 },
  ]
  it.each([
    ['a heavier weight', 82.5, 1, true],
    ['more reps at a weight used before', 70, 9, true],
    ['the same set again', 70, 8, false],
    ['the heaviest weight with the same reps', 80, 3, false],
    ['fewer reps', 70, 7, false],
    ['a lighter weight never used before', 60, 20, false],
    ['no reps entered', 90, null, false],
    ['a failed attempt', 90, 0, false],
    ['bodyweight, with only weighted sets before', null, 30, false],
  ])('%s', (_what, weightKg, reps, expected) => {
    expect(isBestYet({ weightKg, reps }, before)).toBe(expected)
  })

  it('is no improvement when a heavier set already had as many reps', () => {
    const history = [
      { weightKg: 60, reps: 8 },
      { weightKg: 80, reps: 12 },
    ]
    expect(isBestYet({ weightKg: 60, reps: 10 }, history)).toBe(false)
  })

  it('compares bodyweight sets by reps', () => {
    expect(isBestYet({ weightKg: null, reps: 11 }, [{ weightKg: null, reps: 10 }])).toBe(true)
    expect(isBestYet({ weightKg: null, reps: 10 }, [{ weightKg: null, reps: 10 }])).toBe(false)
    // Steppers leave 0 kg behind; that is bodyweight too.
    expect(isBestYet({ weightKg: 0, reps: 11 }, [{ weightKg: null, reps: 10 }])).toBe(true)
  })

  it('claims nothing without earlier sets, or against reps that are not known', () => {
    expect(isBestYet({ weightKg: 100, reps: 5 }, [])).toBe(false)
    expect(isBestYet({ weightKg: 70, reps: 99 }, [{ weightKg: 70, reps: null }])).toBe(false)
    expect(isBestYet({ weightKg: 72.5, reps: 1 }, [{ weightKg: 70, reps: null }])).toBe(true)
  })
})

describe('describeSets', () => {
  it.each([
    [
      [
        [70, 8],
        [70, 8],
        [70, 7],
      ],
      '70kg × 8, 8, 7',
    ],
    [
      [
        [70, 8],
        [72.5, 6],
        [70, 8],
      ],
      '70kg × 8 · 72.5kg × 6 · 70kg × 8',
    ],
    [
      [
        [null, 10],
        [null, 8],
      ],
      '10, 8 reps',
    ],
    [[[null, 1]], '1 rep'],
    [
      [
        [40, null],
        [40, null],
      ],
      '40kg · 40kg',
    ],
  ] as [[number | null, number | null][], string][])('%j', (sets, text) => {
    expect(
      describeSets(
        sets.map(([weightKg, reps]) => ({ weightKg, reps })),
        'kg'
      )
    ).toBe(text)
  })
})
