// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  against,
  baseOf,
  better,
  beyondSum,
  both,
  COSTS,
  highest,
  paired,
  verdict,
  winner,
  type Candidate,
} from '@/lib/ai/eval/retrieval/decide'
import type { Scores } from '@/lib/ai/eval/retrieval/report'

/** Made-up scores of 100 questions: recall 0.5 and what is added, which swings by `noise` from one to the next. */
const made = (added: number, noise = 0, hit = 1): Scores =>
  Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [
      `q${i}`,
      { 'read recall': 0.5 + added + (i % 2 ? noise : -noise), 'read hit': hit },
    ])
  )
const base = made(0)
const candidate = (name: string, cost: number, scores: Scores): Candidate => ({
  name,
  cost,
  scores,
  says: verdict(scores, base),
})
const plain = { ...candidate('base', 2, base) }

describe('a setting against the base', () => {
  it('gains, is not worse, stays undecided or loses answers', () => {
    expect(verdict(made(0.1), base)).toBe('gain')
    expect(verdict(made(-0.01), base)).toBe('not worse')
    expect(verdict(made(-0.03), base)).toBe('undecided')
    expect(verdict(made(0.01, 0.3), base)).toBe('undecided')
    expect(verdict(made(0.1, 0, 0.8), base)).toBe('answers lost')
  })
  it('gets one word in C from both rows', () => {
    expect(both('not worse', 'not worse')).toBe('not worse')
    expect(both('gain', 'not worse')).toBe('gain')
    expect(both('not worse', 'gain')).toBe('not worse')
    expect(both('gain', 'undecided')).toBe('undecided')
    expect(both('not worse', 'answers lost')).toBe('answers lost')
  })
  it('meets the vectors alone only as vectors alone', () => {
    expect(baseOf('C 512 int8, vectors alone')).toBe('base, vectors alone')
    expect(baseOf('A headings, vectors alone')).toBe('base, vectors alone')
    expect(baseOf('D vectors alone')).toBe('base')
    expect(baseOf('C 512 int8')).toBe('base')
  })
  it('is paired on the questions both have', () => {
    const { q0: _, ...fewer } = made(0.1)
    expect(paired(fewer, base)).toMatchObject({ questions: 99 })
    expect(() => paired({ other: base.q0! }, base)).toThrow('No question')
  })
})

describe('the winner of a part', () => {
  it('is the highest gain when it is shown to beat the cheaper one', () => {
    const cheap = candidate('cheap', 3, made(0.03))
    expect(winner([cheap, candidate('dear', 4, made(0.05))], plain).name).toBe('dear')
  })
  it('is the cheaper gain when the difference between the two is not shown', () => {
    const cheap = candidate('cheap', 3, made(0.05))
    const dear = candidate('dear', 4, made(0.06, 0.2))
    expect(dear.says).toBe('gain')
    expect(winner([dear, cheap], plain)).toMatchObject({ name: 'cheap' })
    // The other way round nothing speaks for the dearer one.
    expect(
      winner(
        [
          { ...dear, cost: 3 },
          { ...cheap, cost: 4 },
        ],
        plain
      ).name
    ).toBe('dear')
  })
  it('without a gain is the cheapest that is not worse, and the base at the same cost', () => {
    const small = candidate('small', 1, made(-0.01))
    const smallest = candidate('smallest', 0, made(-0.05))
    expect(winner([small, smallest], plain).name).toBe('small')
    expect(winner([{ ...small, cost: 2 }, smallest], plain).name).toBe('base')
  })
  it('knows the cost of every setting of the protocol', () => {
    const names = Object.values(COSTS).flatMap((part) =>
      Object.keys(part).filter((n) => n !== 'base')
    )
    expect(names).toHaveLength(36)
    expect(new Set(names).size).toBe(36)
    expect(COSTS.C!['C 256 binary']).toBeLessThan(COSTS.C!['C 256 rescored']!)
    expect(COSTS.C!['C 1024 rescored']).toBeLessThan(COSTS.C!['C 256 int8']!)
    expect(Math.max(...Object.values(COSTS.C!))).toBe(COSTS.C!.base)
  })
})

describe('the combinations and the target', () => {
  it('take the higher one, or the cheaper when no difference is shown', () => {
    const dear = candidate('dear', 4, made(0.06, 0.2))
    expect(better(candidate('cheap', 3, made(0.05)), dear)).toBe('cheap')
    expect(better(candidate('cheap', 3, made(0.01)), candidate('dear', 4, made(0.05)))).toBe('dear')
  })
  it('take the highest read recall of a part, or the cheaper one just below it', () => {
    const [low, high] = [candidate('low', 1, made(0.01)), candidate('high', 4, made(0.02, 0.3))]
    expect(highest([plain, low, high])).toBe('high')
    expect(highest([plain, candidate('close', 1, made(0.0195)), high])).toBe('close')
    expect(highest([plain, candidate('worse', 0, made(-0.1))])).toBe('base')
  })
  it('say whether the parts add up', () => {
    const [a, b] = [made(0.02), made(0.03)]
    expect(beyondSum(made(0.05), base, [a, b]).mean).toBeCloseTo(0)
    expect(beyondSum(made(0.03), base, [a, b]).high).toBeLessThan(0)
    expect(beyondSum(made(0.07), base, [a, b]).low).toBeGreaterThan(0)
  })
  it('say how a system stands to the target', () => {
    expect(against(made(0.05), base)).toBe('reaches the target')
    expect(against(made(-0.01), base)).toBe('reaches the target')
    expect(against(made(-0.01, 0.2), base)).toBe('no gap shown')
    expect(against(made(-0.1), base)).toBe('stays behind')
    expect(against(made(0, 0, 0.8), base)).toBe('stays behind')
  })
})
