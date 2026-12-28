#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * What a reranker makes of the app's candidates, on the shipped index and the development part.
 * The scores come from rag/scripts/rerank_experiment.py. No key, no network. See docs/rag-improvement.md.
 *
 *   npx tsx lib/ai/eval/retrieval/rerank.ts --pairs <pairs.json>                    write what is to be scored
 *   npx tsx lib/ai/eval/retrieval/rerank.ts --scores <model.jsonl,...> [--first]    [--todo <file>]
 *
 * --by user: the reranker compares with the user's own words, not with the planner's search. --first:
 * the first window alone counts for a model that cannot read a whole passage. --todo writes the
 * passages that nobody read, for `pool.ts show --rankings <file> --only`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import {
  fromBase64,
  readCorpus,
  readJudgements,
  readQuestions,
  readVectors,
  textKey,
  type Passage,
} from './data'
import { BEFORE, createSearcher, howMany, readUnder, searchedAs, SHIPPED, type Settings } from './rank'
import { fixed, withInterval } from './report'
import { holds, mean, scoreRanking, scoreRead } from './score'

const { values: args } = parseArgs({
  options: {
    pairs: { type: 'string' },
    scores: { type: 'string', default: '' },
    first: { type: 'boolean', default: false },
    by: { type: 'string', default: 'planner' },
    candidates: { type: 'string', default: '10,25' },
    todo: { type: 'string' },
  },
})
/** The limits, each with the number of passages that round 1 found to be enough. */
const GIVEN: [number, Settings['k']][] = [
  [12_000, 'adaptive'],
  [12_000, 10],
  [16_000, 10],
  [24_000, 12],
]
const corpus = readCorpus()
const sources = new Set(corpus.passages.map((p) => p.source))
const searcher = createSearcher(corpus)
const judged = readJudgements('dev')
const { vectors } = readVectors()
const depths = args.candidates.split(',').map(Number)
const files = args.scores
  .split(',')
  .filter(Boolean)
  .map((file) => {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    const rows = lines.map(
      (line) =>
        JSON.parse(line) as Record<'scores' | 'first', Record<string, number>> & { query: string }
    )
    return [
      file,
      new Map(rows.map((row) => [row.query, args.first ? row.first : row.scores])),
    ] as const
  })
const all = readQuestions('dev')
  .filter((q) => q.inScope)
  .map((q) => {
    const query = searchedAs(q)[0]!
    return {
      id: q.id,
      query,
      asked: args.by === 'user' ? q.question : query,
      evidence: judged[q.id]!.evidence.filter((e) => sources.has(e.source)),
      seen: new Set(judged[q.id]!.seen),
      found: new Map(
        depths.map((candidates) => [
          candidates,
          searcher
            .search(query, fromBase64(vectors[textKey(query)]!), { ...SHIPPED, candidates })
            .map((h) => h.passage),
        ])
      ),
    }
  })
// A slow model may have scored a sample only. Then every row is over the same sample.
const questions = all.filter((q) => files.every(([, scores]) => scores.has(q.asked)))
console.log(`${questions.length} of ${all.length} questions have scores from every file`)

if (args.pairs) {
  const pairs: Record<string, string[]> = {}
  for (const q of questions)
    pairs[q.asked] = [
      ...new Set([...(pairs[q.asked] ?? []), ...[...q.found.values()].flat().map((p) => p.id)]),
    ]
  writeFileSync(args.pairs, JSON.stringify(pairs))
}

type Order = Passage[][]
const todo: Record<string, Set<string>> = {}
function measure(order: Order, limit: number, k: Settings['k']) {
  const read = order.map((l, i) => readUnder(limit, l.slice(0, howMany(questions[i]!.query, k))))
  const rows = questions.flatMap((q, i) =>
    q.evidence.length
      ? [{ ...scoreRanking(order[i]!, q.evidence), ...scoreRead(read[i]!, q.evidence) }]
      : []
  ) as Record<string, number>[]
  const unread = questions.map((q, i) => read[i]!.filter((p) => !q.seen.has(textKey(p.text))))
  unread.forEach((l, i) => l.forEach((p) => (todo[questions[i]!.id] ??= new Set()).add(p.id)))
  return {
    rows,
    answers: questions.filter((q, i) =>
      q.evidence.some((e) => e.grade === 2 && read[i]!.some((p) => holds(p, e)))
    ).length,
    unread: unread.flat().length,
    passages: read.flat().length,
  }
}
type Measured = ReturnType<typeof measure>
const versus = (a: Measured, b: Measured, name: string) =>
  `${name} ${fixed(mean(a.rows.map((r) => r[name]!)))} ${withInterval(a.rows.map((r, i) => r[name]! - b.rows[i]![name]!))}`

const app = questions.map((q) => q.found.get(SHIPPED.candidates)!)
const today = measure(app, BEFORE.limit, BEFORE.k)
const orders: [string, Order][] = [['app', app]]
for (const [file, scores] of files)
  for (const depth of depths)
    orders.push([
      `${basename(file, '.jsonl')} ${depth}+${depth}`,
      questions.map((q) => {
        const own = scores.get(q.asked)!
        const at = (p: Passage) => {
          if (own[p.id] === undefined) throw new Error(`${file}: ${q.id} has no score for ${p.id}`)
          return own[p.id]!
        }
        return [...q.found.get(depth)!].sort((a, b) => at(b) - at(a))
      }),
    ])
for (const [limit, k] of GIVEN) {
  const same = measure(app, limit, k)
  console.log(
    `\n${limit} characters, k ${k}: against the app today | against its order at this limit`
  )
  for (const [name, order] of orders) {
    const m = measure(order, limit, k)
    const lines = ['ndcg@10', 'hit@10', 'read hit', 'read recall'].map(
      (x) => `${versus(m, today, x)} | ${versus(m, same, x).split(' ').slice(-3).join(' ')}`
    )
    console.log(
      `  ${name.padEnd(36)} ${lines.join('   ')}   answers ${m.answers}   not judged ${m.unread} of ${m.passages}`
    )
  }
}
if (args.todo)
  writeFileSync(
    args.todo,
    JSON.stringify(Object.fromEntries(Object.entries(todo).map(([id, set]) => [id, [...set]])))
  )
