/** What decides G3, the last test of docs/rag-experiments-2.md. Written down before its questions were opened. */
import type { Evidence } from './data'
import { against, paired, verdict } from './decide'
import { fixed, type Scores } from './report'
import { holds, stillToRead, type Piece } from './score'

export const BASE = 'base'
export const COMBINATION = 'G 1'
export const TARGET = 'target'
/** What these three read decides which evidence counts. */
export const ROWS = [BASE, COMBINATION, TARGET]
/** They decide nothing. What they find counts only in the version that stands beside. */
export const EXTRA = ['target, vectors alone', 'base, vectors alone']

/** The passages of today that have to be read for these pieces, whether somebody has or not. */
export function touched(pieces: Piece[], today: ReadonlyMap<string, Piece[]>): Piece[] {
  const all = pieces.flatMap((p) =>
    stillToRead(
      p,
      () => false,
      today.get(p.source)!,
      () => false
    )
  )
  return [...new Map(all.map((p) => [p.id, p])).values()]
}

/** Of the known evidence, what stands in the passages that were read because of these pieces. */
export function broughtUp(evidence: Evidence[], passages: Piece[]): Evidence[] {
  return evidence.filter((e) => passages.some((p) => holds(p, e)))
}

const line = (a: Scores, b: Scores) =>
  ['read recall', 'read hit']
    .map((measure) => {
      const { mean, low, high } = paired(a, b, measure)
      return `${measure} ${fixed(mean)} [${fixed(low)}, ${fixed(high)}]`
    })
    .join(', ')

/** The two answers of G3, the one against the base first. */
export function conclusion(scores: Record<string, Scores>): string[] {
  const [base, one, target] = ROWS.map((name) => scores[name]!) as [Scores, Scores, Scores]
  const says = verdict(one, base)
  return [
    `Combination 1 less the base: ${line(one, base)}: ${says}. The gain of HyDE is ${says === 'gain' ? 'confirmed' : 'not confirmed'}`,
    `Combination 1 less the target: ${line(one, target)}: ${against(one, target)}`,
  ]
}
