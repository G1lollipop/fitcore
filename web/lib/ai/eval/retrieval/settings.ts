#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Every setting of the app's search at once, on the shipped index and the development part: the words
 * of BM25, the weight, the candidates, the passages given and the character limit, with what each costs.
 * No key, no network. See docs/rag-improvement.md.
 *
 *   npx tsx lib/ai/eval/retrieval/settings.ts [--save <file.json>]
 *
 * Many settings are tried, so the best one looks better than it is. The order of the passages is
 * therefore chosen on one half of the questions, by nDCG@10, and measured on the other, both ways.
 */
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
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
import {
  BEFORE,
  createSearcher,
  howMany,
  joinByRank,
  plainWords,
  readUnder,
  searchedAs,
  SHIPPED,
  withPlainWords,
  type Settings,
} from './rank'
import { fixed, withInterval } from './report'
import { bootstrap, holds, mean, randomNumbers, scoreRanking, scoreRead } from './score'

const WORDS = ['app', 'plain'] as const
const WEIGHTS = [0.5, 0.6, 0.7, 0.8, 0.9, 1]
const CANDIDATES = [10, 25]
const LIMITS = [12_000, 16_000, 20_000, 24_000]
const KS: Settings['k'][] = ['adaptive', 5, 6, 8, 10, 12, 15]
/** A smaller number of passages is taken when it loses no more read recall than this. */
const NEAR = 0.005

const { values: args } = parseArgs({ options: { save: { type: 'string' } } })
const corpus = readCorpus()
const sources = new Set(corpus.passages.map((p) => p.source))
const judged = readJudgements('dev')
const { vectors } = readVectors()
const questions = readQuestions('dev')
  .filter((q) => q.inScope)
  .map((q) => {
    // The planner never wrote more than one search for a question of this part.
    const [query, ...more] = searchedAs(q)
    if (more.length) throw new Error(`${q.id} has several searches`)
    const evidence = judged[q.id]!.evidence.filter((e) => sources.has(e.source))
    return { id: q.id, query: query!, evidence, seen: new Set(judged[q.id]!.seen) }
  })
const scored = questions.flatMap((q, i) => (q.evidence.length ? [i] : []))

type Order = Pick<Settings, 'words' | 'weight' | 'candidates'>
const nameOf = (o: Order) => `${o.words} ${o.weight} ${o.candidates}`
const orders: Order[] = WORDS.flatMap((words) =>
  WEIGHTS.flatMap((weight) => CANDIDATES.map((candidates) => ({ words, weight, candidates })))
)

const searchers = {
  app: createSearcher(corpus),
  plain: createSearcher(withPlainWords(corpus)),
}
const most = Math.max(...CANDIDATES)
const found = questions.map(({ query }) => ({
  vector: searchers.app.byVector(fromBase64(vectors[textKey(query)]!), most),
  app: searchers.app.byWords(query, most),
  plain: searchers.plain.byWords(plainWords(query), most),
}))
// A passage has other words to search in `plain`, so the text and not the object says which it is.
const byText = new Map(corpus.passages.map((p) => [p.text, p]))
const rankings = new Map(
  orders.map((o) => [
    nameOf(o),
    found.map((f) =>
      joinByRank(f.vector.slice(0, o.candidates), f[o.words].slice(0, o.candidates), o.weight).map(
        (h) => byText.get(h.passage.text)!
      )
    ),
  ])
)
const shipped = nameOf(SHIPPED)

const keys = new Map(corpus.passages.map((p) => [p, textKey(p.text)]))
const notJudged = (lists: Passage[][]) =>
  lists.reduce((n, l, i) => n + l.filter((p) => !questions[i]!.seen.has(keys.get(p)!)).length, 0)

const ranked = new Map(
  [...rankings].map(([name, lists]) => [
    name,
    scored.map((i) => scoreRanking(lists[i]!, questions[i]!.evidence)),
  ])
)
const column = (name: string, measure: string) => ranked.get(name)!.map((row) => row[measure]!)
const minus = (a: number[], b: number[]) => a.map((x, i) => x - b[i]!)
const difference = (values: number[]) => {
  const { low, high } = bootstrap(values)
  return `${withInterval(values)}${low > 0 || high < 0 ? ' *' : ''}`
}
const percentile = (values: number[], share: number) =>
  [...values].sort((a, b) => a - b)[Math.ceil(share * values.length) - 1]!

interface Reading {
  order: string
  limit: number
  k: Settings['k']
  hit: number[]
  recall: number[]
  /** Questions of all that get an answer to read. */
  answers: number
  chars: number[]
  passages: number[]
  /** Questions for which a passage was left out for its length. */
  bound: number
  unread: number
}
function reading(order: string, limit: number, k: Settings['k']): Reading {
  const given = rankings.get(order)!.map((l, i) => l.slice(0, howMany(questions[i]!.query, k)))
  const read = given.map((l) => readUnder(limit, l))
  const scores = scored.map((i) => scoreRead(read[i]!, questions[i]!.evidence))
  return {
    order,
    limit,
    k,
    hit: scores.map((s) => s['read hit']!),
    recall: scores.map((s) => s['read recall']!),
    answers: questions.filter((q, i) =>
      q.evidence.some((e) => e.grade === 2 && read[i]!.some((p) => holds(p, e)))
    ).length,
    chars: read.map((l) => l.reduce((n, p) => n + p.text.length, 0)),
    passages: read.map((l) => l.length),
    bound: read.filter((l, i) => l.length < given[i]!.length).length,
    unread: notJudged(read),
  }
}
const base = reading(shipped, BEFORE.limit, BEFORE.k)
const describe = (r: Reading) =>
  [
    `${r.order} | ${r.limit} | k ${r.k}`.padEnd(34),
    `hit ${fixed(mean(r.hit))} ${difference(minus(r.hit, base.hit))}`,
    `recall ${fixed(mean(r.recall))} ${difference(minus(r.recall, base.recall))}`,
    `answer read ${r.answers} of ${questions.length}`,
    `passages ${fixed(mean(r.passages), 1)}`,
    `characters ${percentile(r.chars, 0.5)} / ${percentile(r.chars, 0.95)}`,
    `cut ${r.bound}`,
    `not judged ${r.unread} of ${r.passages.reduce((a, b) => a + b, 0)}`,
  ].join('  ')

console.log(
  `${questions.length} questions, ${scored.length} with evidence; as the app: hit@10 ${withInterval(column(shipped, 'hit@10'))}, nDCG@10 ${withInterval(column(shipped, 'ndcg@10'))}`
)
console.log(describe(base))

console.log(
  '\n1. The order of the passages, against the app (words, weight of the vectors, candidates)'
)
for (const o of orders) {
  const name = nameOf(o)
  const lines = ['hit@10', 'recall@10', 'ndcg@10'].map(
    (m) =>
      `${m} ${fixed(mean(column(name, m)))} ${difference(minus(column(name, m), column(shipped, m)))}`
  )
  const r = reading(name, BEFORE.limit, BEFORE.k)
  console.log(
    `${name.padEnd(14)} ${lines.join('  ')}  read hit ${difference(minus(r.hit, base.hit))}  read recall ${difference(minus(r.recall, base.recall))}  answer read ${r.answers}  not judged in 10: ${notJudged(rankings.get(name)!.map((l) => l.slice(0, 10)))}`
  )
}

/** The best order on some questions, by their place in `scored`. */
const bestOn = (places: number[]) =>
  [...ranked.keys()].reduce((a, b) => {
    const at = (name: string) => mean(places.map((i) => ranked.get(name)![i]!['ndcg@10']!))
    return at(b) > at(a) + 1e-12 ? b : a
  })
const drawn = scored
  .map((q, place) => ({
    place,
    key: createHash('sha256').update(`half:${questions[q]!.id}`).digest('hex'),
  }))
  .sort((a, b) => (a.key < b.key ? -1 : 1))
  .map(({ place }) => place)
const halves = [0, 1].map((half) => drawn.filter((_, i) => i % 2 === half))
console.log('\n2. Chosen on one half, measured on the other')
const outside = halves.map((half, i) => {
  const chosen = bestOn(half)
  const other = halves[1 - i]!
  const gain = other.map(
    (p) => ranked.get(chosen)![p]!['ndcg@10']! - ranked.get(shipped)![p]!['ndcg@10']!
  )
  const own = mean(half.map((p) => ranked.get(chosen)![p]!['ndcg@10']!))
  const app = mean(half.map((p) => ranked.get(shipped)![p]!['ndcg@10']!))
  console.log(`${chosen}: ${fixed(own - app)} where chosen, ${difference(gain)} on the other half`)
  return gain
})
console.log(`both halves together: ${difference(outside.flat())}`)
const next = randomNumbers(2)
const picks = new Map<string, number>()
const gains: number[] = []
for (let draw = 0; draw < 500; draw++) {
  const mixed = scored
    .map((_, place) => ({ place, key: next() }))
    .sort((a, b) => a.key - b.key)
    .map(({ place }) => place)
  const middle = mixed.length >> 1
  const chosen = bestOn(mixed.slice(0, middle))
  picks.set(chosen, (picks.get(chosen) ?? 0) + 1)
  gains.push(
    mean(
      mixed
        .slice(middle)
        .map((p) => ranked.get(chosen)![p]!['ndcg@10']! - ranked.get(shipped)![p]!['ndcg@10']!)
    )
  )
}
console.log(
  `500 other halves: mean ${fixed(mean(gains))} on the half not used; chosen: ${[...picks]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} (${n})`)
    .join(', ')}`
)

const winner = bestOn(scored.map((_, i) => i))
console.log(`\n3. The limit and the passages given, for the app's order and for ${winner}`)
const rows: Reading[] = []
const enoughAt = new Map<number, Settings['k']>()
for (const order of new Set([shipped, winner])) {
  for (const limit of LIMITS) {
    const all = KS.map((k) => reading(order, limit, k))
    const top = Math.max(...all.map((r) => mean(r.recall)))
    const enough = all.slice(1).find((r) => mean(r.recall) >= top - NEAR)!
    if (order === shipped) enoughAt.set(limit, enough.k)
    for (const r of all) console.log(`${describe(r)}${r === enough ? '  <- enough' : ''}`)
    rows.push(...all)
  }
}
console.log("\n4. Other orders against the app's order, both with the same limit and passages")
for (const [limit, k] of enoughAt) {
  const app = reading(shipped, limit, k)
  const more = halves.map((half) =>
    difference(
      minus(
        half.map((p) => app.recall[p]!),
        half.map((p) => base.recall[p]!)
      )
    )
  )
  console.log(
    `${limit} | k ${k}: read recall over the app of today, each half: ${more.join(' and ')}`
  )
  for (const order of new Set(['plain 0.5 10', 'app 0.5 25', 'plain 0.5 25', winner])) {
    const r = reading(order, limit, k)
    console.log(
      `  ${order.padEnd(14)} read hit ${difference(minus(r.hit, app.hit))}  read recall ${difference(minus(r.recall, app.recall))}  answer read ${r.answers}, by the app's order ${app.answers}  not judged ${r.unread}`
    )
  }
}
if (args.save) writeFileSync(args.save, JSON.stringify({ base, rows }) + '\n')
