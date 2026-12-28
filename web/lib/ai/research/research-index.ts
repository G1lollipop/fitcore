import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

/**
 * The knowledge base, searched inside the app: no other service to wait for.
 * The files are built by `scripts/build-research-index.mjs` and are read once
 * per server instance. The ranking is the one of the search in `rag/app/`:
 * nearest vectors and BM25, joined by weighted reciprocal rank.
 */
const INDEX_DIR = join(process.cwd(), 'research-index')

/** The model of the stored vectors. A query must be embedded with the same one. */
export const EMBEDDING_MODEL = 'gemini-embedding-001'
export const EMBEDDING_DIM = 768
/** How many passages each of the two searches puts forward. */
const CANDIDATES = 10
/** Share of the vector search; the rest is BM25. The value the deployed service ran with. */
const VECTOR_WEIGHT = 0.5
const RRF_C = 60
const BM25_K1 = 1.5
const BM25_B = 0.75
const BM25_EPSILON = 0.25

/** What the build script writes to `passages.json.gz`. */
export interface IndexFile {
  model: string
  /** Of `vectors.bin`: a file from another build would rank wrongly without an error. */
  vectorsSha256: string
  sources: string[]
  /** Mean idf over the whole vocabulary: words in most passages get a part of it. */
  averageIdf: number
  /**
   * One line per word, each after a newline: the word, a tab, then for each passage with it, in order, how many
   * passages further on it is and, after a colon, how often it is there if more than once.
   * Kept as text because a query needs only a few of its lines.
   */
  words: string
  /** id, position in `sources`, number of words, text. */
  passages: [id: string, source: number, words: number, text: string][]
}

export interface IndexHit {
  id: string
  source: string
  text: string
  /** Cosine similarity; null when only the word search found it. */
  score: number | null
}

export interface ResearchIndex {
  file: IndexFile
  /** One row of `EMBEDDING_DIM` per passage, each scaled to use the whole int16 range. */
  vectors: Int16Array
  norms: Float64Array
  averageWords: number
}

export function createIndex(file: IndexFile, vectors: Int16Array): ResearchIndex {
  const count = file.passages.length
  if (file.model !== EMBEDDING_MODEL) throw new Error(`Research index was built with ${file.model}`)
  if (createHash('sha256').update(vectors).digest('hex') !== file.vectorsSha256) {
    throw new Error('Research index does not fit together: vectors.bin is from another build')
  }
  if (count === 0 || vectors.length !== count * EMBEDDING_DIM) {
    throw new Error(`Research index does not fit together: ${count} passages, ${vectors.length} vector values`)
  }
  const norms = new Float64Array(count)
  let words = 0
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (let d = i * EMBEDDING_DIM; d < (i + 1) * EMBEDDING_DIM; d++) sum += vectors[d]! * vectors[d]!
    norms[i] = Math.sqrt(sum)
    words += file.passages[i]![2]
  }
  return { file, vectors, norms, averageWords: words / count }
}

let loading: Promise<ResearchIndex> | undefined

export function loadResearchIndex(): Promise<ResearchIndex> {
  loading ??= (async () => {
    const [passages, vectors] = await Promise.all([
      readFile(join(INDEX_DIR, 'passages.json.gz')),
      readFile(join(INDEX_DIR, 'vectors.bin')),
    ])
    return createIndex(
      JSON.parse(gunzipSync(passages).toString('utf8')) as IndexFile,
      // Copied, because a file's bytes need not start where 16-bit values may.
      new Int16Array(Uint8Array.from(vectors).buffer)
    )
  })().catch((err) => {
    loading = undefined
    throw err
  })
  return loading
}

/** The best passages by score, best first. Of equal ones the later passage wins, as in the service. */
function best(scores: Float64Array, accept: (score: number) => boolean): number[] {
  const top: number[] = []
  for (let i = 0; i < scores.length; i++) {
    const score = scores[i]!
    if (!accept(score)) continue
    if (top.length === CANDIDATES && score < scores[top[CANDIDATES - 1]!]!) continue
    const place = top.findIndex((other) => score >= scores[other]!)
    top.splice(place < 0 ? top.length : place, 0, i)
    if (top.length > CANDIDATES) top.pop()
  }
  return top
}

function cosines(index: ResearchIndex, query: readonly number[]): Float64Array {
  const { vectors, norms } = index
  const q = Float32Array.from(query)
  const queryNorm = Math.sqrt(q.reduce((sum, x) => sum + x * x, 0))
  const out = new Float64Array(norms.length)
  for (let i = 0; i < out.length; i++) {
    let dot = 0
    const row = i * EMBEDDING_DIM
    for (let d = 0; d < EMBEDDING_DIM; d++) dot += vectors[row + d]! * q[d]!
    out[i] = dot / (norms[i]! * queryNorm)
  }
  return out
}

/** How often a word is in each passage that has it. */
function passagesWith(words: string, word: string): Map<number, number> {
  const found = new Map<number, number>()
  const start = words.indexOf(`\n${word}\t`)
  if (start < 0) return found
  const end = words.indexOf('\n', start + 1)
  let passage = 0
  for (const entry of words.slice(start + word.length + 2, end < 0 ? undefined : end).split(' ')) {
    const [step, times = '1'] = entry.split(':')
    passage += Number(step)
    found.set(passage, Number(times))
  }
  return found
}

/** BM25 over whole words exactly as written, like the service. */
function bm25({ file, averageWords }: ResearchIndex, query: string): Float64Array {
  const count = file.passages.length
  const scores = new Float64Array(count)
  // A word asked twice counts twice.
  for (const word of query.split(/\s+/).filter(Boolean)) {
    const found = passagesWith(file.words, word)
    if (found.size === 0) continue
    const rarity = Math.log(count - found.size + 0.5) - Math.log(found.size + 0.5)
    const idf = rarity < 0 ? BM25_EPSILON * file.averageIdf : rarity
    for (const [i, times] of found) {
      const length = 1 - BM25_B + (BM25_B * file.passages[i]![2]) / averageWords
      scores[i]! += (idf * times * (BM25_K1 + 1)) / (times + BM25_K1 * length)
    }
  }
  return scores
}

/** The passages for a query, best first: at most `k`, and never more than both searches put forward. */
export function searchIndex(
  index: ResearchIndex,
  query: string,
  queryVector: readonly number[],
  k: number,
  vectorWeight = VECTOR_WEIGHT
): IndexHit[] {
  if (queryVector.length !== EMBEDDING_DIM) throw new Error(`Query vector has ${queryVector.length} values`)
  // Would find nothing by meaning and quietly leave the word search alone.
  if (!queryVector.every(Number.isFinite) || queryVector.every((x) => x === 0))
    throw new Error('Query vector is not usable')
  const similarity = cosines(index, queryVector)
  const byVector = best(similarity, Number.isFinite)
  const byWords = best(bm25(index, query), (score) => score > 0)

  // The same text can be stored twice; it counts as one passage.
  const joined = new Map<string, { at: number; rank: number; score: number | null }>()
  const add = (list: number[], weight: number, score: (at: number) => number | null) =>
    list.forEach((at, position) => {
      const text = index.file.passages[at]![3]
      const hit = joined.get(text) ?? { at, rank: 0, score: score(at) }
      hit.rank += weight / (position + 1 + RRF_C)
      joined.set(text, hit)
    })
  add(byVector, vectorWeight, (at) => similarity[at]!)
  add(byWords, 1 - vectorWeight, () => null)

  return [...joined.values()]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, k)
    .map(({ at, score }) => {
      const [id, source, , text] = index.file.passages[at]!
      return { id, source: index.file.sources[source]!, text, score }
    })
}
