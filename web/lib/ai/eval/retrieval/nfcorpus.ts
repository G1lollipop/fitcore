#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * The second, independent test: NFCorpus (Boteva et al. 2016) as BEIR gives it out. What it may be used
 * for and what not is in docs/rag-improvement.md. Its terms allow academic use, so the data stays outside
 * the repository and out of the app.
 *
 *   npx tsx lib/ai/eval/retrieval/nfcorpus.ts prepare --data <nfcorpus folder> --out <folder>
 *     writes what rag/scripts/embed_experiment.py embeds (`embed`, `queries`, `join`)
 *   npx tsx lib/ai/eval/retrieval/nfcorpus.ts run --data <nfcorpus folder>            BM25 alone
 *   npx tsx lib/ai/eval/retrieval/nfcorpus.ts run --data ... --index <folder>/<model>/dim-512 --weight 0.7
 *
 * Settings: --split dev|test, --weight (1 vectors alone, 0 BM25 alone), --candidates 100,
 *   --words app|plain (plain: lower case, without punctuation, as published runs without a stemmer),
 *   --rankings <file> ({"PLAIN-2": ["MED-10", ...]}, an order made elsewhere)
 * --save <file>, and --against <file> to compare with it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { fromBase64, readCorpus, readVectors, textKey, type Corpus, type Passage } from './data'
import { createSearcher } from './rank'
import { column, difference, fixed, table, type Scores } from './report'
import { mean } from './score'

const readLines = (file: string) => readFileSync(file, 'utf8').trim().split(/\r?\n/)
const readJsonl = <T>(file: string) => readLines(file).map((line) => JSON.parse(line) as T)

export type Labels = Map<string, Map<string, number>>

export function readBeir(folder: string) {
  const labels = (split: string): Labels => {
    const all: Labels = new Map()
    for (const line of readLines(join(folder, `qrels/${split}.tsv`)).slice(1)) {
      const [query, passage, grade] = line.split('\t')
      if (!(Number(grade) > 0)) continue
      if (!all.has(query!)) all.set(query!, new Map())
      all.get(query!)!.set(passage!, Number(grade))
    }
    return all
  }
  const passages = readJsonl<{ _id: string; title: string; text: string }>(
    join(folder, 'corpus.jsonl')
  ).map(({ _id, title, text }): Passage => ({
    id: _id,
    source: _id,
    text: `${title} ${text}`.trim(),
  }))
  const queries = new Map(
    readJsonl<{ _id: string; text: string }>(join(folder, 'queries.jsonl')).map((q) => [
      q._id,
      q.text,
    ])
  )
  return { passages, queries, labels }
}

/** As trec_eval counts, which BEIR reports: the grade itself is the gain. Not the nDCG of score.ts. */
export function scoreList(list: string[], labels: ReadonlyMap<string, number>) {
  const ranking = [...new Set(list)]
  const dcg = (grades: number[]) =>
    grades.slice(0, 10).reduce((sum, grade, i) => sum + grade / Math.log2(i + 2), 0)
  const found = (k: number) => ranking.slice(0, k).filter((id) => labels.has(id)).length
  return {
    'ndcg@10':
      dcg(ranking.map((id) => labels.get(id) ?? 0)) /
      dcg([...labels.values()].sort((a, b) => b - a)),
    'recall@10': found(10) / labels.size,
    'recall@100': found(100) / labels.size,
  }
}

export const plainWords = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? []).join(' ')

function main() {
  const { values: args, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      data: { type: 'string' },
      out: { type: 'string' },
      split: { type: 'string', default: 'test' },
      index: { type: 'string' },
      weight: { type: 'string' },
      candidates: { type: 'string', default: '100' },
      words: { type: 'string', default: 'app' },
      rankings: { type: 'string' },
      save: { type: 'string' },
      against: { type: 'string' },
    },
  })
  if (!args.data || !existsSync(join(args.data, 'corpus.jsonl')))
    throw new Error('--data has to be the unpacked nfcorpus folder')
  const beir = readBeir(args.data)

  if (positionals[0] === 'prepare') {
    if (!args.out) throw new Error('--out is needed')
    mkdirSync(args.out, { recursive: true })
    const asked = ['dev', 'test'].flatMap((s) => [...beir.labels(s).keys()])
    const texts = [...new Set(asked.map((id) => beir.queries.get(id)!))].sort()
    writeFileSync(
      join(args.out, 'passages.jsonl'),
      beir.passages.map((p) => JSON.stringify(p) + '\n').join('')
    )
    writeFileSync(join(args.out, 'asked.json'), JSON.stringify(texts))
    return console.log(`${beir.passages.length} passages, ${texts.length} queries`)
  }
  if (positionals[0] !== 'run') throw new Error('Say prepare or run')

  const plain = args.words === 'plain'
  if (!plain && args.words !== 'app') throw new Error('--words is app or plain')
  const weight = Number(args.weight ?? (args.index ? 1 : 0))
  if (weight > 0 && !args.index && !args.rankings) throw new Error('Vectors need --index')
  const corpus: Corpus = args.index
    ? readCorpus(args.index)
    : { passages: beir.passages, model: 'none', dim: 0, vectors: new Int16Array() }
  if (
    corpus.passages.length !== beir.passages.length ||
    corpus.passages.some((p, i) => p.id !== beir.passages[i]!.id)
  )
    throw new Error(`${args.index} was not made from this data`)
  const stored = args.index ? readVectors(join(args.index, 'query-vectors.json')) : undefined
  if (stored && (stored.model !== corpus.model || stored.dim !== corpus.dim))
    throw new Error('The queries are embedded in another way than the passages')
  const searcher = createSearcher(
    plain
      ? { ...corpus, passages: corpus.passages.map((p) => ({ ...p, search: plainWords(p.text) })) }
      : corpus
  )
  const orders =
    args.rankings && (JSON.parse(readFileSync(args.rankings, 'utf8')) as Record<string, string[]>)
  const candidates = Number(args.candidates)
  const rank = (id: string): string[] => {
    if (orders) return orders[id] ?? []
    const text = beir.queries.get(id)!
    const words = plain ? plainWords(text) : text
    // Each search alone is really alone here; run.ts fills it up with the other one, as the app does.
    if (weight === 0) return searcher.byWords(words, candidates).map((h) => h.passage.id)
    const vector = stored!.vectors[textKey(text)]
    if (!vector) throw new Error(`No vector for "${text}"`)
    const hits =
      weight === 1
        ? searcher.byVector(fromBase64(vector), candidates)
        : searcher.search(words, fromBase64(vector), { weight, candidates })
    return hits.map((h) => h.passage.id)
  }
  const labels = beir.labels(args.split)
  const scores: Scores = Object.fromEntries(
    [...labels].map(([id, wanted]) => [id, scoreList(rank(id), wanted)])
  )
  const how = args.rankings ?? `weight ${weight}, ${candidates} candidates, ${args.words} words`
  table(
    `NFCorpus ${args.split}: ${labels.size} queries, ${corpus.passages.length} passages; ${corpus.model} ${corpus.dim}; ${how}`,
    Object.fromEntries(
      ['ndcg@10', 'recall@10', 'recall@100'].map((n) => [n, fixed(mean(column(scores, n)), 4)])
    )
  )
  if (args.save) writeFileSync(args.save, JSON.stringify({ split: args.split, scores }) + '\n')
  if (args.against) {
    const other = JSON.parse(readFileSync(args.against, 'utf8')) as {
      split: string
      scores: Scores
    }
    if (other.split !== args.split) throw new Error(`${args.against} is of the ${other.split} part`)
    difference(scores, other.scores)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
