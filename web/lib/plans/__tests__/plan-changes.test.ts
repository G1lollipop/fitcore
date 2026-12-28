import { describe, expect, it } from 'vitest'
import { planChanges } from '../plan-changes'
import type { PlanDay, PlanExercise } from '../types'

const ex = (name: string, weight: number | null = null, sets = 3): PlanExercise => ({
  name,
  sets,
  reps_min: 8,
  reps_max: 12,
  weight,
})
const day = (name: string, ...exercises: PlanExercise[]): PlanDay => ({ name, rest_day: !exercises.length, exercises })
const before = [day('Push', ex('Bench', 60), ex('Dips')), day('Rest'), day('Legs', ex('Squat', 100))]

describe('planChanges', () => {
  it('finds nothing in the same week', () => {
    expect(planChanges(before, structuredClone(before))).toEqual([null, null, null])
  })

  it('tells added, changed and removed exercises apart', () => {
    const after = [day('Push', ex('Bench', 60, 5), ex('Fly')), before[1]!, before[2]!]
    expect(planChanges(before, after)).toEqual([
      {
        wasCalled: null,
        nowRest: false,
        reordered: false,
        changes: [
          { kind: 'changed', before: ex('Bench', 60), after: ex('Bench', 60, 5) },
          { kind: 'added', exercise: ex('Fly') },
          { kind: 'removed', exercise: ex('Dips') },
        ],
      },
      null,
      null,
    ])
  })

  it('shows a lost weight as a change', () => {
    const after = [before[0]!, before[1]!, day('Legs', ex('Squat', null))]
    expect(planChanges(before, after)[2]!.changes).toEqual([
      { kind: 'changed', before: ex('Squat', 100), after: ex('Squat', null) },
    ])
  })

  it('names both ends of a move, and a day that becomes rest', () => {
    const [, tue, wed] = planChanges(before, [before[0]!, day('Legs', ex('Squat', 100)), day('Rest')])
    expect(tue).toMatchObject({ wasCalled: null, changes: [{ kind: 'movedFrom', day: 2 }] })
    expect(wed).toMatchObject({ nowRest: true, wasCalled: null, changes: [{ kind: 'movedTo', day: 1 }] })
  })

  it('notices a new order and a new day name', () => {
    const after = [day('Chest', ex('Dips'), ex('Bench', 60)), before[1]!, before[2]!]
    expect(planChanges(before, after)[0]).toEqual({ wasCalled: 'Push', nowRest: false, reordered: true, changes: [] })
  })
})
