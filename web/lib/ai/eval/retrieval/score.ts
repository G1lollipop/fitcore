/** Scores of one ranking against the evidence of a question, and what can be said about their differences. */
import type { Evidence, Judgement, Passage } from './data'

/** Of a quote that is cut by the edge of a passage, this much in one piece still counts as the evidence. */
const ENOUGH = 0.7
const SHINGLE = 8
/** A passage counts as judged when this much of it stands in passages that were read for the question. */
const SEEN = 0.9

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const plain = (text: string) => ` ${words(text).join(' ')} `

const plainTexts = new WeakMap<Passage, string>()
const plainOf = (passage: Passage) => {
  let text = plainTexts.get(passage)
  if (text === undefined) plainTexts.set(passage, (text = plain(passage.text)))
  return text
}

/** Whether a passage holds a quote: by its words, so that a new chunking, spacing or case changes nothing. */
export function holds(
  passage: Passage,
  { source, quote }: Pick<Evidence, 'source' | 'quote'>,
  share = ENOUGH
): boolean {
  if (passage.source !== source) return false
  const text = plainOf(passage)
  const parts = words(quote)
  const size = Math.ceil(parts.length * share)
  for (let from = 0; from + size <= parts.length; from++) {
    if (text.includes(` ${parts.slice(from, from + size).join(' ')} `)) return true
  }
  return false
}

/** Every run of 8 words. */
export const shingles = (passage: Pick<Passage, 'text'>): string[] => {
  const parts = words(passage.text)
  if (parts.length <= SHINGLE) return [parts.join(' ')]
  return parts
    .slice(0, parts.length - SHINGLE + 1)
    .map((_, i) => parts.slice(i, i + SHINGLE).join(' '))
}

export type Judge = (passage: Passage) => boolean
/** Tells whether a passage was read for the question: itself, or its words in another chunking. */
export function wasJudged(
  judgement: Judgement,
  keyOf: (passage: Passage) => string,
  textOf: ReadonlyMap<string, Passage>
): Judge {
  const seen = new Set(judgement.seen)
  let known: Set<string> | undefined
  return (passage) => {
    if (seen.has(keyOf(passage)) || judgement.evidence.some((e) => holds(passage, e))) return true
    known ??= new Set(
      judgement.seen.flatMap((key) => (textOf.has(key) ? shingles(textOf.get(key)!) : []))
    )
    const own = shingles(passage)
    return own.filter((s) => known!.has(s)).length >= SEEN * own.length
  }
}

/** What each passage adds: the evidence it is the first to hold. The same quote twice counts once. */
function newEvidence(ranking: Passage[], evidence: Evidence[]): number[][] {
  const left = new Set(evidence.keys())
  return ranking.map((passage) => {
    const here = [...left].filter((i) => holds(passage, evidence[i]!))
    here.forEach((i) => left.delete(i))
    return here
  })
}

const discount = (place: number) => 1 / Math.log2(place + 2)
/** 3 for an answer, 1 for help: one answer is worth more than two pieces that only help. */
const gain = (grade: number) => 2 ** grade - 1

export const DEPTHS = [1, 3, 5, 8, 10] as const
/** nDCG at these depths. */
const TOPS = [5, 10] as const

/**
 * nDCG by pieces of evidence, not by passages. Each piece is discounted by the passages above its own
 * that hold nothing new of its grade or better: by what had to be read in vain. So a perfect order
 * scores 1, and the best possible is the same number however the text is cut: the `top` best pieces
 * with nothing in vain. That many passages can hold more pieces, so of what was found the `top` that
 * count most are taken too.
 */
function ndcg(all: number[][], evidence: Evidence[], top: number): number {
  const added = all.slice(0, top)
  const best = added.map((here) => Math.max(0, ...here.map((i) => evidence[i]!.grade)))
  const dcg = added.flatMap((here, rank) =>
    here.map((i) => {
      const { grade } = evidence[i]!
      return gain(grade) * discount(best.slice(0, rank).filter((other) => other < grade).length)
    })
  )
  const topBest = (values: number[]) =>
    values
      .sort((a, b) => b - a)
      .slice(0, top)
      .reduce((a, b) => a + b, 0)
  return topBest(dcg) / topBest(evidence.map((e) => gain(e.grade)))
}

/** All between 0 and 1. `hit` asks for an answer (grade 2) when the question has one, else for any evidence. */
export function scoreRanking(ranking: Passage[], evidence: Evidence[]): Record<string, number> {
  const best = Math.max(...evidence.map((e) => e.grade))
  const wanted = (i: number) => evidence[i]!.grade === best
  const added = newEvidence(ranking, evidence)
  const out: Record<string, number> = {}
  for (const k of DEPTHS) {
    const found = added.slice(0, k).flat()
    out[`hit@${k}`] = found.some(wanted) ? 1 : 0
    out[`recall@${k}`] = found.length / evidence.length
  }
  const first = added.findIndex((here) => here.some(wanted))
  out.mrr = first < 0 ? 0 : 1 / (first + 1)
  for (const top of TOPS) out[`ndcg@${top}`] = ndcg(added, evidence, top)
  return out
}

export function scoreRead(read: Passage[], evidence: Evidence[]): Record<string, number> {
  const best = Math.max(...evidence.map((e) => e.grade))
  const found = newEvidence(read, evidence).flat()
  return {
    'read hit': found.some((i) => evidence[i]!.grade === best) ? 1 : 0,
    'read recall': found.length / evidence.length,
  }
}

/** Numbers that look random and are the same in every run. */
export function randomNumbers(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

export const mean = (values: readonly number[]) =>
  values.reduce((sum, x) => sum + x, 0) / values.length

/** The mean and its 95% interval, from drawing the questions again with replacement. */
export function bootstrap(
  values: readonly number[],
  draws = 10_000
): { mean: number; low: number; high: number } {
  const next = randomNumbers(1)
  const means = Float64Array.from({ length: draws }, () => {
    let sum = 0
    for (let i = 0; i < values.length; i++) sum += values[Math.floor(next() * values.length)]!
    return sum / values.length
  }).sort()
  return {
    mean: mean(values),
    low: means[Math.floor(draws * 0.025)]!,
    high: means[Math.ceil(draws * 0.975) - 1]!,
  }
}

/** The smallest true difference that `n` pairs find 4 times in 5, with two sides of 5%. */
export const detectable = (deviation: number, n: number) => (2.8 * deviation) / Math.sqrt(n)

/** A piece of another cut: its place in the work, and the passage of today around it. */
export type Piece = Passage & { at: [number, number]; within?: string }

/** Pieces of one work that touch or overlap, as one text. */
export function joined(read: Piece[]): Piece[] {
  const out: Piece[] = []
  for (const piece of [...read].sort((a, b) =>
    a.source === b.source ? a.at[0] - b.at[0] : a.source < b.source ? -1 : 1
  )) {
    const last = out.at(-1)
    // The splitter drops the spaces between two pieces.
    if (!last || last.source !== piece.source || piece.at[0] > last.at[1] + 4) {
      out.push({ ...piece })
      continue
    }
    if (piece.at[1] <= last.at[1]) continue
    const overlap = Math.max(0, last.at[1] - piece.at[0])
    last.text += (overlap ? '' : ' ') + piece.text.slice(overlap)
    last.at = [last.at[0], piece.at[1]]
  }
  return out
}

/**
 * The passages of today that have to be read before a piece counts as judged: none when it was read, in
 * itself or in other words. A piece over a border is judged when all that hold more than a bit of it are.
 */
export function stillToRead(piece: Piece, judged: Judge, today: Piece[], seen: Judge): Piece[] {
  if (judged(piece)) return []
  return today.filter(
    (p) =>
      p.source === piece.source &&
      Math.min(p.at[1], piece.at[1]) - Math.max(p.at[0], piece.at[0]) > 50 &&
      !seen(p)
  )
}
