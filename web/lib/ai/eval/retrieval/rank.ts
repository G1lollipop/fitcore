/**
 * The app's ranking (`lib/ai/research-index.ts`), with its fixed numbers as settings and for any
 * passages and vectors. A test holds the two together: with `SHIPPED` they answer the same.
 */
import { RESEARCH_MAX_CHARS, RESEARCH_MAX_PASSAGES } from '@/lib/ai/coach-limits'
import { adaptiveK } from './adaptive-k'
import type { Corpus, Passage, Question } from './data'

export interface Settings {
  /** Share of the vector search; the rest is BM25. */
  weight: number
  /** How many passages each of the two searches puts forward. */
  candidates: number
  /** How many passages a search returns; `adaptive` is the rule the app had before. */
  k: number | 'adaptive'
  /** Most characters the model reads in one answer. */
  limit: number
  /** What BM25 compares: words as they are written, or in lower case and without punctuation. */
  words: 'app' | 'plain'
}
export const SHIPPED: Settings = {
  weight: 0.5,
  candidates: 10,
  k: RESEARCH_MAX_PASSAGES,
  limit: RESEARCH_MAX_CHARS,
  words: 'app',
}
/** The app until round 3. The tables of rounds 1 and 2 compare with it. */
export const BEFORE: Settings = { ...SHIPPED, k: 'adaptive', limit: 12_000 }

const RRF_C = 60
const BM25_K1 = 1.5
const BM25_B = 0.75
const BM25_EPSILON = 0.25

export interface Hit {
  passage: Passage
  /** Cosine similarity; null when only the word search found it. */
  score: number | null
}

export interface Searcher {
  search(
    query: string,
    vector: ArrayLike<number>,
    settings: Pick<Settings, 'weight' | 'candidates'>
  ): Hit[]
  /** The best `count` by meaning alone and by words alone. */
  byVector(vector: ArrayLike<number>, count: number): Hit[]
  byWords(query: string, count: number): Hit[]
  /** Joined by the scores themselves, each from 0 to 1 over the candidates of both searches. */
  searchByScore: Searcher['search']
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean)

/** The app's word search takes "Creatine" and "creatine," for other words than "creatine". */
export const plainWords = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')
/** The same passages for a search by plain words. The query has to go through `plainWords` too. */
export const withPlainWords = (corpus: Corpus): Corpus => ({
  ...corpus,
  passages: corpus.passages.map((p) => ({ ...p, search: plainWords(p.search ?? p.text) })),
})

export function createSearcher(
  { passages, vectors, dim }: Corpus,
  rows = passages.map((_, i) => i)
): Searcher {
  const count = rows.length
  const norms = new Float64Array(count)
  const lengths = new Float64Array(count)
  const found = new Map<string, number[]>()
  let total = 0
  rows.forEach((row, i) => {
    let sum = 0
    for (let d = row * dim; d < (row + 1) * dim; d++) sum += vectors[d]! * vectors[d]!
    norms[i] = Math.sqrt(sum)
    const words = wordsOf(passages[row]!.search ?? passages[row]!.text)
    lengths[i] = words.length
    total += words.length
    const times = new Map<string, number>()
    for (const word of words) times.set(word, (times.get(word) ?? 0) + 1)
    for (const [word, n] of times) {
      const list = found.get(word)
      if (list) list.push(i, n)
      else found.set(word, [i, n])
    }
  })
  const rarity = (n: number) => Math.log(count - n + 0.5) - Math.log(n + 0.5)
  let idfSum = 0
  for (const list of found.values()) idfSum += rarity(list.length / 2)
  const averageIdf = idfSum / found.size
  const averageWords = total / count

  /** Of equal ones the later passage wins, as in the app. */
  const best = (
    scores: Float64Array,
    most: number,
    accept: (score: number) => boolean
  ): number[] => {
    const top: number[] = []
    for (let i = 0; i < count; i++) {
      const score = scores[i]!
      if (!accept(score) || (top.length === most && score < scores[top[most - 1]!]!)) continue
      const place = top.findIndex((other) => score >= scores[other]!)
      top.splice(place < 0 ? top.length : place, 0, i)
      if (top.length > most) top.pop()
    }
    return top
  }

  // Many settings ask the same question.
  const known = new WeakMap<ArrayLike<number>, Float64Array>()
  const cosines = (query: ArrayLike<number>): Float64Array => {
    if (known.has(query)) return known.get(query)!
    if (query.length !== dim)
      throw new Error(`The query vector has ${query.length} values, the index ${dim}`)
    const q = Float32Array.from(query)
    const norm = Math.sqrt(q.reduce((sum, x) => sum + x * x, 0))
    const similarity = new Float64Array(count).map((_, i) => {
      let dot = 0
      const from = rows[i]! * dim
      for (let d = 0; d < dim; d++) dot += vectors[from + d]! * q[d]!
      return dot / (norms[i]! * norm)
    })
    known.set(query, similarity)
    return similarity
  }

  const bm25 = (query: string): Float64Array => {
    const scores = new Float64Array(count)
    for (const word of wordsOf(query)) {
      const list = found.get(word)
      if (!list) continue
      const rare = rarity(list.length / 2)
      const idf = rare < 0 ? BM25_EPSILON * averageIdf : rare
      for (let at = 0; at < list.length; at += 2) {
        const i = list[at]!
        const times = list[at + 1]!
        const length = 1 - BM25_B + (BM25_B * lengths[i]!) / averageWords
        scores[i]! += (idf * times * (BM25_K1 + 1)) / (times + BM25_K1 * length)
      }
    }
    return scores
  }

  const passage = (i: number) => passages[rows[i]!]!
  return {
    byVector: (vector, most) => {
      const similarity = cosines(vector)
      return best(similarity, most, Number.isFinite).map((i) => ({
        passage: passage(i),
        score: similarity[i]!,
      }))
    },
    byWords: (query, most) =>
      best(bm25(query), most, (x) => x > 0).map((i) => ({ passage: passage(i), score: null })),
    search: (query, vector, { weight, candidates }) => {
      const similarity = cosines(vector)
      const hits = (list: number[], score: (i: number) => number | null): Hit[] =>
        list.map((i) => ({ passage: passage(i), score: score(i) }))
      return joinByRank(
        hits(best(similarity, candidates, Number.isFinite), (i) => similarity[i]!),
        hits(
          best(bm25(query), candidates, (x) => x > 0),
          () => null
        ),
        weight
      )
    },
    searchByScore: (query, vector, { weight, candidates }) => {
      const both = [cosines(vector), bm25(query)] as const
      const found = [
        ...new Set([
          ...best(both[0], candidates, Number.isFinite),
          ...best(both[1], candidates, (x) => x > 0),
        ]),
      ]
      const [meaning, words] = both.map((scores) => {
        const own = found.map((i) => scores[i]!)
        const least = Math.min(...own)
        const range = Math.max(...own) - least
        return own.map((x) => (range ? (x - least) / range : 0))
      })
      return found
        .map((i, n) => ({ i, joined: weight * meaning![n]! + (1 - weight) * words![n]! }))
        .sort((a, b) => b.joined - a.joined)
        .map(({ i }) => ({ passage: passage(i), score: both[0][i]! }))
    },
  }
}

/** Weighted reciprocal rank, as in the app. The same text counts once. */
export const joinByRank = (byVector: Hit[], byWords: Hit[], weight: number): Hit[] =>
  joinLists([byVector, byWords], [weight, 1 - weight])

/** Any number of lists, with equal shares when none are given. */
export function joinLists(lists: Hit[][], shares = lists.map(() => 1 / lists.length)): Hit[] {
  const joined = new Map<string, { hit: Hit; rank: number }>()
  lists.forEach((list, n) =>
    list.forEach((hit, position) => {
      const entry = joined.get(hit.passage.text) ?? { hit, rank: 0 }
      entry.rank += shares[n]! / (position + 1 + RRF_C)
      joined.set(hit.passage.text, entry)
    })
  )
  return [...joined.values()].sort((a, b) => b.rank - a.rank).map(({ hit }) => hit)
}

/** The searches of one answer. A question the coach answers without a search is searched as it is typed. */
export const searchedAs = (q: Question) => (q.queries?.length ? q.queries : [q.question])

/** The lists of several searches as one: one after the other in each place, each passage once. */
export function takeTurns(lists: Passage[][]): Passage[] {
  const all = Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) =>
    lists.flatMap((l) => l[i] ?? [])
  ).flat()
  return [...new Map(all.map((p) => [p.text, p])).values()]
}

export const howMany = (query: string, k: Settings['k']) =>
  k === 'adaptive' ? adaptiveK(query) : k

/**
 * What the model reads of the passages it is given, in order: whole passages up to the limit, as
 * `formatPassages` in `lib/ai/agent.ts` hands them over. One that does not fit is left out, and a
 * shorter one after it can still get in. A `rule` can leave out more, by what was read before.
 */
export function readUnder(
  limit: number,
  passages: Passage[],
  rule?: { may(passage: Passage): boolean; took(passage: Passage): void }
): Passage[] {
  const read: Passage[] = []
  const given = new Set<string>()
  let chars = 0
  for (const passage of passages) {
    if (given.has(passage.text)) continue
    const text = chars === 0 ? passage.text.slice(0, limit) : passage.text
    if (chars + text.length > limit || rule?.may(passage) === false) continue
    rule?.took(passage)
    chars += text.length
    given.add(passage.text)
    read.push(text === passage.text ? passage : { ...passage, text })
  }
  return read
}
