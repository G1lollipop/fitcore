/** The settings of the second series, one change of the base each. See docs/rag-experiments-2.md. */
import { newStemmer } from 'snowball-stemmers'
import type { Corpus, Passage } from './data'
import { createSearcher, joinByRank, joinLists, plainWords, type Hit } from './rank'
import { bootstrap, shingles } from './score'

export const LIMIT = 24_000
/** Pieces that each of the two searches puts forward: as much text as the app's 10 passages. */
export const CANDIDATES = 21
/** The second search runs when nothing is closer than this: the lowest quarter of the questions. */
export const FAR = 0.565

// --- C. Vectors ----------------------------------------------------------------

export const DIMS = [1024, 512, 256]
export const FORMS = ['full', 'int8', 'binary', 'rescored'] as const
export type Form = (typeof FORMS)[number]
/** What a vector of `dim` values takes: to search in memory, and in the file. */
export const bytesOf = (dim: number, form: Form) => ({
  memory: { full: dim * 2, int8: dim, binary: dim / 8, rescored: dim / 8 }[form],
  disk: { full: dim * 2, int8: dim, binary: dim / 8, rescored: dim }[form],
})

export type ByVector = (vector: ArrayLike<number>, count: number) => Hit[]

const signs = (
  values: ArrayLike<number>,
  from: number,
  dim: number,
  to: Uint32Array,
  at: number
) => {
  for (let d = 0; d < dim; d++) if (values[from + d]! > 0) to[at + (d >> 5)]! |= 1 << (d & 31)
}
const ones = (x: number) => {
  x -= (x >>> 1) & 0x55555555
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}

/**
 * `ordered` asks twice for the same question, and the shorter list is the start of the longer one. Not
 * so when rescoring, where a longer list has more candidates.
 */
function once(byVector: ByVector): ByVector {
  let last: { vector: ArrayLike<number>; count: number; hits: Hit[] } | undefined
  return (vector, count) => {
    if (last?.vector !== vector || last.count < count)
      last = { vector, count, hits: byVector(vector, count) }
    return last.hits.slice(0, count)
  }
}

/** The first `dim` values of each vector, in smaller numbers, and the search over them. */
export function vectorSearch(
  { passages, vectors, dim: stored }: Corpus,
  dim: number,
  form: Form
): ByVector {
  const count = passages.length
  if (dim > stored) throw new Error(`The vectors have ${stored} values, not ${dim}`)
  const small = new Int16Array(count * dim)
  for (let i = 0; i < count; i++) {
    const row = vectors.subarray(i * stored, i * stored + dim)
    if (form === 'full') {
      small.set(row, i * dim)
      continue
    }
    let largest = 0
    for (const x of row) largest = Math.max(largest, Math.abs(x))
    for (let d = 0; d < dim; d++) small[i * dim + d] = Math.round((row[d]! * 127) / largest)
  }
  // Without words, because only the vectors are searched here.
  const bare = passages.map((p) => ({ ...p, search: '' }))
  const own = new Map(bare.map((p, i) => [p as Passage, i]))
  const exact = createSearcher({ passages: bare, vectors: small, dim, model: '' })
  const back = (hits: Hit[]) => hits.map((h) => ({ ...h, passage: passages[own.get(h.passage)!]! }))
  if (form === 'full' || form === 'int8')
    return (vector, most) => back(exact.byVector(Array.from(vector).slice(0, dim), most))

  const width = Math.ceil(dim / 32)
  const bits = new Uint32Array(count * width)
  for (let i = 0; i < count; i++) signs(vectors, i * stored, dim, bits, i * width)
  const nearest = (vector: ArrayLike<number>, most: number) => {
    const query = new Uint32Array(width)
    signs(vector, 0, dim, query, 0)
    // How many signs differ is a small whole number, so the pieces are sorted by counting.
    const at: number[][] = Array.from({ length: dim + 1 }, () => [])
    for (let i = 0; i < count; i++) {
      let differ = 0
      for (let w = 0; w < width; w++) differ += ones(bits[i * width + w]! ^ query[w]!)
      at[differ]!.push(i)
    }
    const top: [row: number, score: number][] = []
    for (let differ = 0; differ <= dim && top.length < most; differ++)
      // Of equal ones the later piece wins, as in the other searches.
      for (const i of at[differ]!.reverse().slice(0, most - top.length))
        top.push([i, 1 - (2 * differ) / dim])
    return top
  }
  if (form === 'binary')
    return (vector, most) =>
      nearest(vector, most).map(([i, score]) => ({ passage: passages[i]!, score }))
  return (vector, most) => {
    const query = Array.from(vector).slice(0, dim)
    const length = Math.hypot(...query)
    return nearest(vector, most * 4)
      .map(([i]) => {
        const row = small.subarray(i * dim, (i + 1) * dim)
        let dot = 0
        let sum = 0
        for (let d = 0; d < dim; d++) {
          dot += row[d]! * query[d]!
          sum += row[d]! ** 2
        }
        return { passage: passages[i]!, score: dot / (Math.sqrt(sum) * length) }
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, most)
  }
}

// --- D. Words -----------------------------------------------------------------

/** Lucene's English stop words. */
const STOP = new Set(
  'a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with'.split(
    ' '
  )
)
const stemmer = newStemmer('english')
const stemmed = new Map<string, string>()
export const stems = (text: string) =>
  plainWords(text)
    .split(' ')
    .filter((word) => !STOP.has(word))
    .map((word) => {
      let stem = stemmed.get(word)
      if (stem === undefined) stemmed.set(word, (stem = stemmer.stem(word)))
      return stem
    })
    .join(' ')

export type ByWords = (query: string, count: number) => Hit[]
export function stemSearch({ passages }: Corpus): ByWords {
  const search = passages.map((p) => ({ ...p, search: stems(p.search ?? p.text) }))
  const own = new Map(search.map((p, i) => [p as Passage, i]))
  const searcher = createSearcher({
    passages: search,
    vectors: new Int16Array(),
    dim: 0,
    model: '',
  })
  return (query, most) =>
    searcher
      .byWords(stems(query), most)
      .map((h) => ({ ...h, passage: passages[own.get(h.passage)!]! }))
}

// --- E. The question ----------------------------------------------------------

export interface Asked {
  query: string
  vector: ArrayLike<number>
  /** What the small model wrote for it. */
  wordings?: { query: string; vector: ArrayLike<number> }[]
  hyde?: ArrayLike<number>
}

/** Halfway between two vectors, each counted the same whatever its length. */
export function halfway(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const [x, y] = [Array.from(a), Array.from(b)]
  const [m, n] = [Math.hypot(...x), Math.hypot(...y)]
  return x.map((value, i) => value / m + y[i]! / n)
}

// --- The searches of A to E ---------------------------------------------------

/** What a setting finds, best first, when each of its searches puts `count` pieces forward. */
export type Find = (asked: Asked, count: number) => Hit[]

/** The base's search over any pieces: the base itself, and A and B with their own pieces. */
export function baseSearch(corpus: Corpus): { joined: Find; alone: Find; words: Find } {
  const searcher = createSearcher(corpus)
  return {
    joined: ({ query, vector }, candidates) =>
      searcher.search(query, vector, { weight: 0.5, candidates }),
    // One search has to put forward as much as two.
    alone: ({ vector }, count) => searcher.byVector(vector, count * 2),
    words: ({ query }, count) => searcher.byWords(query, count * 2),
  }
}

/** Every setting of C, D and E over the base's pieces, by name. The base and E1 or E2 can be left out. */
export function searches(corpus: Corpus): Record<string, Find> {
  const searcher = createSearcher(corpus)
  const base = baseSearch(corpus)
  const found: Record<string, Find> = { base: base.joined, 'base, vectors alone': base.alone }
  for (const dim of DIMS)
    for (const form of FORMS) {
      if (dim === corpus.dim && form === 'full') continue
      if (dim > corpus.dim) continue
      const search = vectorSearch(corpus, dim, form)
      const byVector = form === 'rescored' ? search : once(search)
      found[`C ${dim} ${form}`] = ({ query, vector }, count) =>
        joinByRank(byVector(vector, count), searcher.byWords(query, count), 0.5)
      found[`C ${dim} ${form}, vectors alone`] = ({ vector }, count) => byVector(vector, count * 2)
    }

  const byStems = stemSearch(corpus)
  found['D BM25 alone'] = base.words
  found['D vectors alone'] = base.alone
  for (const weight of [0.3, 0.7])
    found[`D ranks ${weight}`] = ({ query, vector }, candidates) =>
      searcher.search(query, vector, { weight, candidates })
  for (const weight of [0.3, 0.5, 0.7])
    found[`D scores ${weight}`] = ({ query, vector }, candidates) =>
      searcher.searchByScore(query, vector, { weight, candidates })
  found['D stems'] = ({ query, vector }, count) =>
    joinByRank(searcher.byVector(vector, count), byStems(query, count), 0.5)
  found['D stems alone'] = ({ query }, count) => byStems(query, count * 2)

  const several: Find = (asked, count) =>
    joinLists([asked, ...asked.wordings!].map((one) => base.joined(one, count)))
  found['E wordings'] = several
  found['E HyDE'] = ({ query, vector, hyde }, candidates) =>
    searcher.search(query, halfway(vector, hyde!), { weight: 0.5, candidates })
  found['E second search'] = (asked, count) =>
    (searcher.byVector(asked.vector, 1)[0]?.score ?? 0) < FAR
      ? several(asked, count)
      : base.joined(asked, count)
  return found
}

/** One list for reading: what the search finds, then the rest of the same search at twice the depth. */
export function ordered(find: Find, asked: Asked, count = CANDIDATES): Passage[] {
  const deep = find(asked, count * 2)
  const all = [...find(asked, count), ...deep].map((h) => h.passage)
  return [...new Map(all.map((p) => [p.text, p])).values()]
}

// --- F. What is read ----------------------------------------------------------

export type Gather = (list: Passage[]) => Passage[]

/** Each with the piece before and after it in the work. `pieces` holds every work's in its order. */
export function withNeighbours(pieces: Passage[]): Gather {
  const at = new Map(pieces.map((p, i) => [p, i]))
  return (list) => [
    ...new Set(
      list.flatMap((piece) => {
        const i = at.get(piece)!
        return [piece, pieces[i - 1], pieces[i + 1]].filter((p) => p?.source === piece.source)
      }) as Passage[]
    ),
  ]
}

export function atMost(count: number): Gather {
  return (list) => {
    const taken = new Map<string, number>()
    return list.filter(({ source }) => {
      taken.set(source, (taken.get(source) ?? 0) + 1)
      return taken.get(source)! <= count
    })
  }
}

/** Without a piece when half of its runs of 8 words stand in the ones above it. */
export const withoutRepeats: Gather = (list) => {
  const taken = new Set<string>()
  return list.filter((piece) => {
    const own = shingles(piece)
    if (own.filter((s) => taken.has(s)).length >= own.length / 2) return false
    own.forEach((s) => taken.add(s))
    return true
  })
}

/** Part F over the base's order. */
export const readings = (pieces: Passage[]): Record<string, { gather: Gather; limit: number }> => ({
  ...Object.fromEntries(
    [8_000, 12_000, 16_000].map((limit) => [`F ${limit}`, { gather: (l: Passage[]) => l, limit }])
  ),
  'F neighbours': { gather: withNeighbours(pieces), limit: LIMIT },
  'F 3 of a work': { gather: atMost(3), limit: LIMIT },
  'F no repeats': { gather: withoutRepeats, limit: LIMIT },
})

// --- What is decided --------------------------------------------------------

/** A loss of read recall that still counts as "not worse". */
const MARGIN = 0.02

/** The protocol's words for a difference to the base. */
export function verdict(recall: number[], hit: number[]): string {
  const [r, h] = [bootstrap(recall), bootstrap(hit)]
  if (h.high < 0) return 'answers lost'
  if (r.low > 0) return 'gain'
  return r.low > -MARGIN ? 'not worse' : 'undecided'
}

// --- Chroma's test ------------------------------------------------------------

/** Share of the evidence that is in what was read, both as places in the text. */
export function shareRead(read: [number, number][], evidence: [number, number][]): number {
  const held = new Set<number>()
  for (const [a, b] of read) for (let i = a; i < b; i++) held.add(i)
  let all = 0
  let found = 0
  for (const [a, b] of evidence)
    for (let i = a; i < b; i++) {
      all++
      if (held.has(i)) found++
    }
  return found / all
}
