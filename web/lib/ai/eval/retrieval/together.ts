/** Part G of docs/rag-experiments-2.md: the parts put together, and one part at a time taken out again. */
import type { Corpus } from './data'
import { baseSearch, halfway, stemSearch, vectorSearch, type Find, type Form } from './parts'
import { createSearcher, joinByRank } from './rank'

/** One value for each part. What is read (F) is the base's in both combinations. */
export interface Parts {
  A: 'base' | 'overlap-0'
  B: 'nothing' | 'title'
  C: Form
  D: 'ranks' | 'stems' | 'vectors alone'
  E: 'query' | 'HyDE'
}
export const BASE: Parts = { A: 'base', B: 'nothing', C: 'full', D: 'ranks', E: 'query' }

/** Combination 1 has the winners, combination 2 the highest read recall of each part. */
export const COMBINATIONS: Record<string, Parts> = {
  'G 1': { ...BASE, C: 'rescored', E: 'HyDE' },
  'G 2': { A: 'overlap-0', B: 'title', C: 'int8', D: 'stems', E: 'HyDE' },
}

/** The setting of A to E that has only this part. */
export const ALONE: { [Part in keyof Parts]: (value: Parts[Part]) => string } = {
  A: (cut) => `A ${cut}`,
  B: (what) => `B ${what}`,
  C: (form) => `C 1024 ${form}`,
  D: (how) => `D ${how}`,
  E: (how) => `E ${how}`,
}

/** The combination with each of its parts back at the base's value, one at a time. */
export function takenOut(parts: Parts): { part: keyof Parts; alone: string; parts: Parts }[] {
  return (Object.keys(BASE) as (keyof Parts)[])
    .filter((part) => parts[part] !== BASE[part])
    .map((part) => ({
      part,
      alone: (ALONE[part] as (value: string) => string)(parts[part]),
      parts: { ...parts, [part]: BASE[part] },
    }))
}

/** The folder with the pieces of a cut and what they carry. */
export const folderOf = ({ A, B }: Parts) =>
  B === 'nothing' ? A : A === 'base' ? 'title' : `${A}-title`

/** The search of a combination over the pieces of its folder. */
export function together(corpus: Corpus, parts: Parts): Find {
  const plain = createSearcher(corpus)
  const byVector = parts.C === 'full' ? plain.byVector : vectorSearch(corpus, corpus.dim, parts.C)
  const byWords = parts.D === 'stems' ? stemSearch(corpus) : plain.byWords
  return ({ query, vector, hyde }, count) => {
    const by = parts.E === 'HyDE' ? halfway(vector, hyde!) : vector
    // One search has to put forward as much as two.
    if (parts.D === 'vectors alone') return byVector(by, count * 2)
    return joinByRank(byVector(by, count), byWords(query, count), 0.5)
  }
}
