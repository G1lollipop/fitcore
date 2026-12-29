/** The rules of docs/rag-experiments-2.md, written down before the first score. */
import { bytesOf, DIMS, FORMS } from './parts'
import type { Scores } from './report'
import { bootstrap, mean } from './score'

/** A loss of read recall that still counts as "not worse". */
const MARGIN = 0.02
const RECALL = 'read recall'
const HIT = 'read hit'

export type Verdict = 'gain' | 'not worse' | 'undecided' | 'answers lost'

export const isAlone = (name: string) => /alone$/.test(name)
/** What a setting is compared with: vectors alone with the base's, all else with the whole base. */
export const baseOf = (name: string) =>
  isAlone(name) && !name.startsWith('D ') ? 'base, vectors alone' : 'base'

/** The questions that both have scores for. */
const shared = (a: Scores, b: Scores) => Object.keys(a).filter((id) => b[id])
/** `a` less `b` on each question both have, with its interval. */
export function paired(a: Scores, b: Scores, measure = RECALL) {
  const deltas = shared(a, b).map((id) => a[id]![measure]! - b[id]![measure]!)
  if (!deltas.length) throw new Error('No question has scores in both')
  return { ...bootstrap(deltas), questions: deltas.length }
}

export function verdict(scores: Scores, base: Scores): Verdict {
  const recall = paired(scores, base)
  if (paired(scores, base, HIT).high < 0) return 'answers lost'
  if (recall.low > 0) return 'gain'
  return recall.low > -MARGIN ? 'not worse' : 'undecided'
}

/** One word for a setting of C, from its row with BM25 and the one of the vectors alone. */
export function both(joined: Verdict, alone: Verdict): Verdict {
  if (joined === 'answers lost' || alone === 'answers lost') return 'answers lost'
  if (joined === 'undecided' || alone === 'undecided') return 'undecided'
  return joined
}

/**
 * What is cheaper, by part: a lower number. The same number is the same cost.
 * A: every cut needs about as many vectors, so the work to cut counts. B: with a model or without. C:
 * bytes in memory, then on disk. D: with vectors or without, then the stemmer. E: how much the small
 * model writes for a question. F: characters read; the settings that read 24,000 cost the same.
 */
export const COSTS: Record<string, Record<string, number>> = {
  A: order(['base', 'A overlap-0', 'A overlap-360', 'A paragraphs', 'A headings', 'A semantic']),
  B: order(['base', 'B title', 'B context']),
  C: Object.fromEntries(
    DIMS.flatMap((dim) =>
      FORMS.map((form) => {
        const { memory, disk } = bytesOf(dim, form)
        const name = dim === 1024 && form === 'full' ? 'base' : `C ${dim} ${form}`
        return [name, memory + disk / 10_000]
      })
    )
  ),
  D: {
    ...order(['D BM25 alone', 'D stems alone', 'D vectors alone', 'base', 'D stems']),
    ...Object.fromEntries(
      ['ranks 0.3', 'ranks 0.7', 'scores 0.3', 'scores 0.5', 'scores 0.7'].map((x) => [`D ${x}`, 3])
    ),
  },
  E: order(['base', 'E second search', 'E wordings', 'E HyDE']),
  F: { base: 0, 'F 3 of a work': 0, 'F no repeats': 0, 'F neighbours': 0 },
  // Reported as a saving of its own, because both combinations read 24,000 characters.
  'F, length': { 'F 8000': 8, 'F 12000': 12, 'F 16000': 16, base: 24 },
}
/** Combination 1 is the cheaper: no headings to find, no stems, an eighth of the memory. */
export const COMBINED = order(['G 1', 'G 2'])
function order(names: string[]): Record<string, number> {
  return Object.fromEntries(names.map((name, i) => [name, i]))
}

export interface Candidate {
  name: string
  cost: number
  says: Verdict
  scores: Scores
}
const recallOf = ({ scores }: Candidate) => mean(Object.values(scores).map((s) => s[RECALL]!))

/**
 * The winner of a part: the gain with the highest read recall, or the cheapest gain that it is not
 * shown to be better than. Without a gain the cheapest that is not worse; at the same cost the base.
 */
export function winner(candidates: Candidate[], base: Candidate): { name: string; why: string } {
  const gains = candidates
    .filter((c) => c.says === 'gain')
    .sort((a, b) => recallOf(b) - recallOf(a) || a.cost - b.cost)
  const [best] = gains
  if (best) {
    const cheaper = gains
      .filter((c) => c.cost < best.cost && paired(best.scores, c.scores).low <= 0)
      .sort((a, b) => a.cost - b.cost)[0]
    return cheaper
      ? { name: cheaper.name, why: `a gain; ${best.name} is not shown to be better` }
      : { name: best.name, why: 'the gain with the highest read recall' }
  }
  const [saving] = candidates
    .filter((c) => c.says === 'not worse' && c.cost < base.cost)
    .sort((a, b) => a.cost - b.cost || recallOf(b) - recallOf(a))
  return saving
    ? { name: saving.name, why: 'the cheapest that is not worse' }
    : { name: 'base', why: 'no gain, and nothing cheaper is not worse' }
}

/** Combination 2: the highest read recall, also where nothing is shown. Within 0.001 the cheaper. */
export function highest(candidates: Candidate[]): string {
  const most = Math.max(...candidates.map(recallOf))
  return candidates
    .filter((c) => recallOf(c) >= most - 0.001)
    .sort((a, b) => a.cost - b.cost || recallOf(b) - recallOf(a))[0]!.name
}

/**
 * G2: what a combination gains, less what its parts gain alone, by question. Below 0 the parts get in
 * each other's way; when the interval holds 0, no difference to their sum is shown.
 */
export function beyondSum(together: Scores, base: Scores, alone: Scores[]) {
  const ids = Object.keys(together).filter((id) => base[id] && alone.every((one) => one[id]))
  const gain = (one: Scores, id: string) => one[id]![RECALL]! - base[id]![RECALL]!
  return bootstrap(
    ids.map((id) => gain(together, id) - alone.reduce((sum, one) => sum + gain(one, id), 0))
  )
}

/** G1: of two, the one with the higher read recall; the cheaper one when no difference is shown. */
export function better(a: Candidate, b: Candidate): string {
  const [high, low] = recallOf(a) >= recallOf(b) ? [a, b] : [b, a]
  return low.cost < high.cost && paired(high.scores, low.scores).low <= 0 ? low.name : high.name
}

/** G3: a system against the target. */
export function against(scores: Scores, target: Scores): string {
  const recall = paired(scores, target)
  const says = verdict(scores, target)
  if (says === 'gain' || says === 'not worse') return 'reaches the target'
  return says === 'answers lost' || recall.high < 0 ? 'stays behind' : 'no gap shown'
}
