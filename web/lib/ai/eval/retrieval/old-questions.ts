#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * The older questions of `rag/eval/golden_dataset_en.json`, whose labels only name a work: whether a
 * passage of that work is found and read. They are searched as they are written, not in the coach's
 * words. No key, no network.
 *
 *   npx tsx lib/ai/eval/retrieval/old-questions.ts [characters the model reads] [weight of the vectors]
 */
import { readFileSync } from 'node:fs'
import { fromBase64, readCorpus, type Passage } from './data'
import { createSearcher, howMany, readUnder, SHIPPED } from './rank'

interface Old {
  id: string
  question: string
  in_scope: boolean
  relevant_sources: { source: string }[]
}
const read = <T>(path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const { queries } = read<{ queries: Record<string, { vector: string }> }>(
  '../fixtures/research-queries.json'
)
const vectors = new Map(Object.entries(queries).map(([id, q]) => [id, fromBase64(q.vector)]))
const limit = Number(process.argv[2] ?? SHIPPED.limit)
const settings = { ...SHIPPED, weight: Number(process.argv[3] ?? SHIPPED.weight) }

const corpus = readCorpus()
const searcher = createSearcher(corpus)
const sources = new Set(corpus.passages.map((p) => p.source))
const missed: string[] = []
const found = { 'hit@1': 0, 'hit@3': 0, 'hit@5': 0, 'hit@8': 0, 'hit@10': 0, read: 0 }
let count = 0
for (const q of read<Old[]>('../../../../../rag/eval/golden_dataset_en.json')) {
  const wanted = new Set(q.relevant_sources.map((s) => s.source).filter((s) => sources.has(s)))
  if (!q.in_scope || !wanted.size || !vectors.has(q.id)) continue
  count++
  const ranking = searcher.search(q.question, vectors.get(q.id)!, settings).map((h) => h.passage)
  const has = (list: Passage[]) => list.some((p) => wanted.has(p.source))
  for (const k of [1, 3, 5, 8, 10] as const) if (has(ranking.slice(0, k))) found[`hit@${k}`]++
  if (has(readUnder(limit, ranking.slice(0, howMany(q.question, settings.k))))) found.read++
  else missed.push(`${q.id} ${q.question}`)
}
console.log(`${count} questions, ${limit} characters, weight ${settings.weight}`, found)
console.log(`The work is not read:\n${missed.map((m) => `  ${m}`).join('\n')}`)
