/** What G3 of docs/rag-experiments-2.md let each embedding model read, for the comparison of answers. */
import { join } from 'node:path'
import { readQuestions, textKey } from '../retrieval/data'
import { LARGE, piecesOf, readIndex, SMALL } from '../retrieval/own'
import { baseSearch, LIMIT, ordered } from '../retrieval/parts'
import { readUnder } from '../retrieval/rank'
import type { Piece } from '../retrieval/score'
import type { Arm } from './data'

/** By question and arm the pieces that are read, by `textKey`, in their order. */
export type Lists = Record<string, Record<Arm, string[]>>

/**
 * Made as in `final.ts`, whose folders these are: A is its base, B its target. A question without a
 * stored search has no list: the coach answers it without research.
 */
export function makeLists({ data, base, asked }: Record<'data' | 'base' | 'asked', string>): Lists {
  const small = readIndex(base, join(asked, SMALL, 'query-vectors.json'))
  const large = readIndex(
    join(data, 'base', LARGE),
    join(asked, 'Qwen3-Embedding-4B/query-vectors.json')
  )
  if (!small || !large) throw new Error('An index of pieces is missing')
  const arms = [small, large].map((index) => ({ index, find: baseSearch(index.corpus).joined }))
  return Object.fromEntries(
    readQuestions('test')
      .filter((q) => q.inScope && q.queries?.length)
      .map(({ id, queries }) => {
        const [query] = queries!
        const [A, B] = arms.map(({ index, find }) =>
          readUnder(LIMIT, ordered(find, { query: query!, vector: index.vectorOf(query!) })).map(
            (p) => textKey(p.text)
          )
        )
        return [id, { A: A!, B: B! }]
      })
  )
}

/** The pieces of the lists, by `textKey`. `folder`: the pieces of the base from cut_experiment.py. */
export const readPieces = (folder: string): Map<string, Piece> =>
  new Map(piecesOf(folder).map((p) => [textKey(p.text), p]))
