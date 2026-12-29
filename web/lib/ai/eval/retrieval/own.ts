/** Our own questions for the second series: the indexes, the labels, what is still to be read, the scores. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  fromBase64,
  readCorpus,
  readQuestions,
  readVectors,
  textKey,
  textsByKey,
  type Evidence,
  type Judgements,
  type Passage,
  type Split,
} from './data'
import { readUnder, searchedAs } from './rank'
import type { Scores } from './report'
import {
  joined,
  mean,
  scoreRanking,
  scoreRead,
  stillToRead,
  wasJudged,
  type Judge,
  type Piece,
} from './score'

export const SMALL = 'Qwen3-Embedding-0.6B/dim-1024'
export const LARGE = 'Qwen3-Embedding-4B/dim-2560'

export const readJson = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T
export const piecesOf = (folder: string) =>
  readFileSync(join(folder, 'passages.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Piece)

/** An index with the vectors of its queries, or nothing when it is not made yet. */
export function readIndex(folder: string, asked = join(folder, 'query-vectors.json')) {
  if (!existsSync(join(folder, 'vectors.bin'))) return
  const { vectors, model, dim } = readVectors(asked)
  const corpus = readCorpus(folder)
  if (model !== corpus.model || dim !== corpus.dim)
    throw new Error(`${folder}: the queries are embedded in another way than the pieces`)
  const read = new Map<string, Int16Array>()
  const vectorOf = (text: string) => {
    const stored = vectors[textKey(text)]
    if (!stored) throw new Error(`${folder} has no vector for "${text}"`)
    if (!read.has(text)) read.set(text, fromBase64(stored))
    return read.get(text)!
  }
  return { corpus, vectorOf }
}
export type Index = NonNullable<ReturnType<typeof readIndex>>

export interface OwnQuestion {
  id: string
  question: string
  query: string
  evidence: Evidence[]
  /** Whether a passage of today was read for it, and whether a piece was. */
  seen: Judge
  judged: Judge
}

/** The questions in scope of one part, with their labels. `also`: only what has evidence there too counts. */
export function ownTest(split: Split, labels: Judgements, also?: Judgements) {
  const shipped = readCorpus()
  const inIndex = new Set(shipped.passages.map((p) => p.source))
  const textOf = textsByKey(shipped)
  const keys = new Map(shipped.passages.map((p) => [p.id, textKey(p.text)]))
  const questions = readQuestions(split)
    .filter((q) => q.inScope)
    .map((q): OwnQuestion => {
      const { seen, evidence } = labels[q.id] ?? { seen: [], evidence: [] }
      const read = new Set(seen)
      const known = new Map<string, boolean>()
      // By the words that were read, not by a known quote: the rest of its passage can be unread.
      const judge = wasJudged({ seen, evidence: [] }, (p) => textKey(p.text), textOf)
      const isJudged = (p: Passage) => {
        // The same piece comes back in most settings.
        if (!known.has(p.text)) known.set(p.text, judge(p))
        return known.get(p.text)!
      }
      return {
        id: q.id,
        question: q.question,
        query: searchedAs(q)[0]!,
        // To compare two sets of labels, only questions that have evidence in both are counted.
        evidence:
          also && !also[q.id]?.evidence.some((e) => inIndex.has(e.source))
            ? []
            : evidence.filter((e) => inIndex.has(e.source)),
        seen: (p: Passage) => read.has(keys.get(p.id)!) || isJudged(p),
        judged: isJudged,
      }
    })
  return { shipped, questions }
}

/** The passages of today around the pieces that nobody has read. `data`: the folder of cut_experiment.py. */
export function toRead(data: string, questions: Pick<OwnQuestion, 'judged' | 'seen'>[]) {
  // Every cut names the passages of today, so their places come from the pieces of `today`.
  const today = Map.groupBy(piecesOf(join(data, 'today')), (p) => p.source)
  return (piece: Piece, i: number) => {
    const q = questions[i]!
    return stillToRead(piece, q.judged, today.get(piece.source)!, q.seen)
  }
}

/** The scores by question of what is read of each list, with the share that nobody judged. */
export function measure(
  questions: Pick<OwnQuestion, 'id' | 'evidence'>[],
  open: (piece: Piece, i: number) => Piece[],
  order: Piece[][],
  limit: number
) {
  const read = order.map((list) => readUnder(limit, list) as Piece[])
  const scores: Scores = {}
  questions.forEach((q, i) => {
    if (!q.evidence.length) return
    scores[q.id] = {
      ...scoreRead(joined(read[i]!), q.evidence),
      'ndcg@10': scoreRanking(order[i]!, q.evidence)['ndcg@10']!,
    }
  })
  const unread = read.flatMap((list, i) => list.filter((p) => open(p, i).length)).length
  const chars = mean(read.map((l) => l.reduce((n, p) => n + p.text.length, 0)))
  return { scores, unread: unread / read.flat().length, chars }
}
