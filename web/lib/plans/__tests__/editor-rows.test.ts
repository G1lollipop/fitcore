import { describe, expect, it } from 'vitest'
import { measured, PLANNED, textOf, typeInto, type GymUnit } from '@/lib/units'
import {
  blankExerciseRow,
  rowEdits,
  rowsToStructure,
  starterWeekRows,
  structureToRows,
  type ExerciseRow,
} from '../editor-rows'

describe('editor-rows', () => {
  it('builds the default Mon/Wed/Fri starter week', () => {
    const rows = starterWeekRows()
    expect(rows).toHaveLength(7)
    expect(rows.map((d) => d.rest)).toEqual([false, true, false, true, false, true, true])
    expect(rows[0]).toEqual({ name: 'Day 1', rest: false, exercises: [blankExerciseRow()] })
    expect(rows[2]?.name).toBe('Day 2')
    expect(rows[4]?.name).toBe('Day 3')
    expect(rows[1]).toEqual({ name: 'Rest', rest: true, exercises: [] })
  })

  it('round-trips sheet structures while keeping blank -> null and "0" -> 0', () => {
    const rows = structureToRows({
      days: [
        {
          name: 'Push',
          rest_day: false,
          exercises: [
            { name: 'Bench', sets: 3, reps_min: 8, reps_max: 12, weight: 60 },
            { name: 'Dips', sets: 0, reps_min: null, reps_max: 10, weight: 0 },
          ],
        },
      ],
    })
    expect(rows[0]?.exercises[1]).toEqual({
      name: 'Dips',
      sets: '0',
      repsMin: '',
      repsMax: '10',
      weight: measured(0),
    })

    const saved = rowsToStructure(rows, 'null')
    expect(saved.days[0]?.exercises).toEqual([
      { name: 'Bench', sets: 3, reps_min: 8, reps_max: 12, weight: 60 },
      { name: 'Dips', sets: 0, reps_min: null, reps_max: 10, weight: 0 },
    ])
  })

  it('applies editor default semantics (blank/"0"/invalid -> 3/8/12) and omits weight', () => {
    const rows = starterWeekRows()
    rows[0]!.exercises = [
      { name: '  Squat  ', sets: '0', repsMin: '', repsMax: 'bad', weight: measured(100) },
      { name: '   ', sets: '5', repsMin: '5', repsMax: '5', weight: measured(null) },
    ]
    const saved = rowsToStructure(rows, 'default')
    expect(saved.days[0]).toEqual({
      name: 'Day 1',
      rest_day: false,
      exercises: [{ name: 'Squat', sets: 3, reps_min: 8, reps_max: 12 }],
    })
    expect('weight' in saved.days[0]!.exercises[0]!).toBe(false)
    expect(saved.days[2]).toEqual({ name: 'Day 2', rest_day: true, exercises: [] })
  })

  it('performs pure row edits without mutating the input array', () => {
    const start = starterWeekRows()
    const added = rowEdits.addExercise(start, 0)
    expect(start[0]?.exercises).toHaveLength(1)
    expect(added[0]?.exercises).toHaveLength(2)

    const patched = rowEdits.patchExercise(
      rowEdits.patchExercise(added, 0, 0, { name: 'A' }),
      0,
      1,
      { name: 'B' }
    )
    const moved = rowEdits.moveExercise(patched, 0, 0, 1)
    expect(moved[0]?.exercises.map((e) => e.name)).toEqual(['B', 'A'])
    expect(rowEdits.moveExercise(moved, 0, 1, 1)).toBe(moved)

    const removed = rowEdits.removeExercise(moved, 0, 0)
    expect(removed[0]?.exercises.map((e) => e.name)).toEqual(['A'])

    const rested = rowEdits.toggleRest(removed, 0)
    // The exercises stay while Rest is ticked, but are not saved with a rest day.
    expect(rested[0]).toEqual({ ...removed[0], rest: true })
    expect(rowsToStructure(rested, 'null').days[0]).toEqual({ name: 'Day 1', rest_day: true, exercises: [] })
    expect(rowsToStructure(rested, 'default').days[0]).toEqual({ name: 'Day 1', rest_day: true, exercises: [] })
    expect(rowEdits.toggleRest(rested, 0)).toEqual(removed)

    // A day that had none gets a blank row to start with.
    const training = rowEdits.toggleRest(start, 1)
    expect(training[1]).toMatchObject({ rest: false, exercises: [blankExerciseRow()] })
  })
})

describe('a planned weight', () => {
  const save = (weight: ExerciseRow['weight']) => {
    const rows = starterWeekRows()
    rows[0]!.exercises = [{ ...blankExerciseRow(), name: 'Squat', weight }]
    return rowsToStructure(rows, 'null').days[0]!.exercises[0]!.weight
  }

  it('is saved exactly as stored when it was only looked at in pounds', () => {
    const stored = measured<GymUnit>(60)
    expect(textOf(PLANNED, stored, 'lb')).toBe('130')
    expect(save(stored)).toBe(60)
    expect(save(typeInto(PLANNED, stored, '130', 'lb'))).toBe(60)
  })

  it('reads 137.5 lb again after it was typed and stored', () => {
    const kg = save(typeInto(PLANNED, measured<GymUnit>(60), '137.5', 'lb'))
    expect(textOf(PLANNED, measured<GymUnit>(kg), 'lb')).toBe('137.5')
  })
})
