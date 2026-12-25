// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkLimit, chooseLimit, halves, type Scored } from '../limit'

const scored = (covered: boolean, ...scores: number[]): Scored[] =>
  scores.map((score, i) => ({
    id: `${covered ? 'c' : 'n'}${String(i).padStart(2, '0')}`,
    covered,
    score,
  }))

describe('a limit for the search', () => {
  it('splits both kinds of questions in halves', () => {
    const [first, second] = halves([...scored(false, 0.6, 0.61, 0.62), ...scored(true, 0.7, 0.71)])
    expect(first.map((s) => s.id)).toEqual(['c00', 'n00', 'n02'])
    expect(second.map((s) => s.id)).toEqual(['c01', 'n01'])
  })

  it('lies below every covered question, also when the two kinds overlap', () => {
    expect(chooseLimit([...scored(true, 0.7, 0.8), ...scored(false, 0.6, 0.64)])).toBeCloseTo(0.67)
    expect(chooseLimit([...scored(true, 0.7, 0.8), ...scored(false, 0.6, 0.75)])).toBeCloseTo(0.65)
    expect(chooseLimit([...scored(true, 0.7), ...scored(false, 0.75)])).toBe(0.7)
  })

  it('is not good enough with too few questions, or when it hides covered ones', () => {
    const ten = scored(false, ...Array.from({ length: 10 }, () => 0.6))
    const covered = scored(true, ...Array.from({ length: 20 }, () => 0.7))
    expect(checkLimit([...covered, ...ten], 0.65)).toMatchObject({
      lost: 0,
      caught: 10,
      good: true,
    })
    expect(checkLimit([...covered, ...ten.slice(1)], 0.65).good).toBe(false)
    expect(checkLimit([...covered, ...ten], 0.75)).toMatchObject({ lost: 20, good: false })
    expect(checkLimit([...covered, ...ten], 0.6)).toMatchObject({ caught: 0, good: false })
  })
})
