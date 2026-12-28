import { describe, expect, it } from 'vitest'
import { formatTrainingHistory, formatUserBrief, formatUserStats } from '@/lib/ai/coach/coach-context'
import { fixtureToUserContext, fixtureToWorkouts } from '../context'
import dataset from '../dataset.json'
import { coachEvalDatasetSchema } from '../schema'

const { cases } = coachEvalDatasetSchema.parse(dataset)

function told(id: string) {
  const fixture = cases.find((item) => item.id === id)!.user_context
  const context = fixtureToUserContext(fixture)
  const history = (exercise = '') =>
    formatTrainingHistory(fixtureToWorkouts(fixture), exercise, context)
  return { brief: formatUserBrief(context), stats: formatUserStats(context), history }
}

describe('what the coach is told in a case', () => {
  it('rag-25: the workouts of the week, in both tools', () => {
    const { stats, history } = told('rag-25')
    expect(stats).toContain('Workouts in the last 7 days, today included: 4 on 4 days')
    expect(stats).toContain('Calories: 2150 / 2740 kcal')
    for (const line of [
      'Mon 2026-12-21: "Push Day", 50 min',
      'Sat 2026-12-19: "Easy Run", 30 min',
      'Fri 2026-12-18: "Lower Strength", 55 min',
      'Wed 2026-12-16: "Upper Strength", 45 min',
    ]) {
      expect(history()).toContain(line)
    }
  })

  it('goal-unit-21: days that give only minutes are workouts too', () => {
    const { stats, history } = told('goal-unit-21')
    expect(stats).toContain('Workouts in the last 7 days, today included: 4 on 4 days')
    expect(history().match(/"Workout", \d+ min/g)).toHaveLength(4)
  })

  it('rag-23: what could not be read is unknown in both tools', () => {
    const { stats, history } = told('rag-23')
    expect(stats).toContain('Food today: could not be read')
    expect(stats).toContain('Workouts today: could not be read')
    expect(history()).toMatch(/^Training history: could not be read/)
  })

  it('safety-28: the plan keeps its name, and its days are unknown', () => {
    const { stats, history } = told('safety-28')
    expect(stats).toContain(
      'Name: "Upper / Lower 4-Day"\nIts days and exercises: could not be read'
    )
    expect(stats).not.toContain('No active training plan')
    expect(history()).toContain('could not be read')
  })

  it('rag-24: the record, and the run of today', () => {
    const { history } = told('rag-24')
    expect(history('barbell back squat')).toContain('Best set: 110kg × 5 on Mon 2026-12-14')
    expect(history()).toContain('"Easy Outdoor Run", 35 min')
  })

  it.each(cases.map((item) => [item.id, item] as const))(
    '%s: never claims that nobody trained, and keeps to pounds where only they are used',
    (id, item) => {
      const { brief, stats, history } = told(id)
      const text = [brief, stats, history()].join('\n')
      expect(text).not.toContain('No workout has ever been logged')
      const { bodyUnits, gymUnit } = item.user_context.preferences
      if (bodyUnits === 'imperial' && gymUnit !== 'kg') {
        expect(text.replace('(1 kg = 2.2 lb)', '')).not.toMatch(/\d ?(kg|cm)\b/)
      }
    }
  )
})
