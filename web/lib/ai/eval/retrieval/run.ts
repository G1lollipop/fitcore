#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Measures a search on the retrieval test, from stored vectors: no key, no network. See
 * docs/rag-improvement.md for the measures and for when the test part may be opened.
 *
 *   npx tsx lib/ai/eval/retrieval/run.ts                              the shipped search, development part
 *   npx tsx lib/ai/eval/retrieval/run.ts --weight 0.7 --limit 24000   compared with the shipped search
 *   npx tsx lib/ai/eval/retrieval/run.ts --index <folder>             another chunking or model
 *   npx tsx lib/ai/eval/retrieval/run.ts --sizes <sizes.json>         one collection in nested sizes
 *
 * Settings: --weight 0.5, --candidates 10, --k adaptive, --limit 12000, --words app|plain (of BM25),
 *   --query coach|user,
 *   --embed <query vectors of the index's model>, --rankings <file> (an order made elsewhere, such as
 *   by a reranker: {"r001": ["passage id", ...]}; it replaces the search)
 * Compared with: --against shipped (the shipped index and settings), or a file written with --save
 * --judged <folder,...>: other indexes whose passages were judged, so that they are known under a new cut
 * Others: --split dev|test, --causes (each miss and why), --groups (scores by kind of question),
 *   --save <file>
 * sizes.json: {"233": ["a.txt", ...], "1000": [...]}, smallest first; each holds the ones before it.
 *   Or a manifest.csv that starts with the columns place,size,id: a work belongs to its size and all larger ones.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  fromBase64,
  judgementsFile,
  questionsFile,
  readCorpus,
  readJudgements,
  readQuestions,
  readSizes,
  readVectors,
  textKey,
  textsByKey,
  type Corpus,
  type Judgement,
  type Passage,
  type Question,
  type Split,
} from './data'
import {
  createSearcher,
  howMany,
  plainWords,
  readUnder,
  searchedAs,
  SHIPPED,
  takeTurns,
  withPlainWords,
  type Settings,
} from './rank'
import { AREAS } from './areas'
import { column, difference, fixed, table, withInterval, type Scores } from './report'
import { holds, joined, mean, scoreRanking, scoreRead, wasJudged, type Piece } from './score'

const { values: args } = parseArgs({
  options: {
    split: { type: 'string', default: 'dev' },
    index: { type: 'string' },
    embed: { type: 'string' },
    rankings: { type: 'string' },
    query: { type: 'string', default: 'coach' },
    weight: { type: 'string' },
    candidates: { type: 'string' },
    k: { type: 'string' },
    limit: { type: 'string' },
    words: { type: 'string', default: 'app' },
    against: { type: 'string' },
    save: { type: 'string' },
    sizes: { type: 'string' },
    judged: { type: 'string' },
    causes: { type: 'boolean', default: false },
    groups: { type: 'boolean', default: false },
  },
})

const split = args.split as Split
const settings: Settings = {
  weight: Number(args.weight ?? SHIPPED.weight),
  candidates: Number(args.candidates ?? SHIPPED.candidates),
  k: args.k && args.k !== 'adaptive' ? Number(args.k) : 'adaptive',
  limit: Number(args.limit ?? SHIPPED.limit),
  words: args.words as Settings['words'],
}
if (!['app', 'plain'].includes(settings.words)) throw new Error('--words is app or plain')
const questions = readQuestions(split)
const judgements = readJudgements(split)
const NONE: Judgement = { seen: [], evidence: [] }
const judgementOf = (q: Question) => judgements[q.id] ?? NONE
/** The evidence that an index can hold: works of the larger collection are judged too. */
const evidenceIn = (corpus: Corpus) => {
  const sources = new Set(corpus.passages.map((p) => p.source))
  return (q: Question) => judgementOf(q).evidence.filter((e) => sources.has(e.source))
}

/** What the judged passages say, also when the index under test is cut in another way. */
const folders = [args.index, ...(args.judged?.split(',') ?? [])].filter((f) => f !== undefined)
const judgedTexts = textsByKey(readCorpus(), ...[...new Set(folders)].map((f) => readCorpus(f)))
const keys = new WeakMap<Passage, string>()
const keyOf = (p: Passage) => {
  if (!keys.has(p)) keys.set(p, textKey(p.text))
  return keys.get(p)!
}
const judges = new Map(questions.map((q) => [q.id, wasJudged(judgementOf(q), keyOf, judgedTexts)]))

interface Run {
  /** In the order of the search, as far as it goes. */
  ranking: Passage[]
  /** What one answer gets: `k` passages of each search, whole, up to the limit. */
  read: Passage[]
  given: Passage[]
  /** Highest similarity of any passage. */
  top: number
}

const queriesOf = (q: Question, how: string | undefined) =>
  how === 'coach' ? searchedAs(q) : [q.question]

function search(
  corpus: Corpus,
  how: Settings,
  options: { query?: string; embed?: string; rankings?: string } = {},
  sources?: Set<string>
): Map<string, Run> {
  const rows = corpus.passages.flatMap((p, i) => (!sources || sources.has(p.source) ? [i] : []))
  const stored = readVectors(options.embed)
  if (stored.model !== corpus.model || stored.dim !== corpus.dim)
    throw new Error(
      `The passages are embedded with ${corpus.model} (${corpus.dim}), the queries with ${stored.model} (${stored.dim}): give --embed`
    )
  const plain = how.words === 'plain'
  const searcher = createSearcher(plain ? withPlainWords(corpus) : corpus, rows)
  const orders =
    options.rankings &&
    (JSON.parse(readFileSync(options.rankings, 'utf8')) as Record<string, string[]>)
  const byId = orders && new Map(corpus.passages.map((p) => [p.id, p]))
  return new Map(
    questions.map((q) => {
      const queries = queriesOf(q, options.query)
      const vectors = queries.map((text) => {
        const vector = stored.vectors[textKey(text)]
        if (!vector) throw new Error(`No vector for "${text}": see ask.ts`)
        return fromBase64(vector)
      })
      const lists =
        orders && byId
          ? [(orders[q.id] ?? []).flatMap((id) => byId.get(id) ?? [])]
          : queries.map((text, i) =>
              searcher
                .search(plain ? plainWords(text) : text, vectors[i]!, how)
                .map((h) => h.passage)
            )
      const given = lists.flatMap((list, i) => list.slice(0, howMany(queries[i]!, how.k)))
      const top = Math.max(...vectors.map((v) => searcher.byVector(v, 1)[0]!.score!))
      return [q.id, { ranking: takeTurns(lists), given, read: readUnder(how.limit, given), top }]
    })
  )
}

/** As in cuts.ts: a quote cut in two was read when both pieces were, if the index knows their places. */
const asText = (read: Passage[]) => (read.every((p) => 'at' in p) ? joined(read as Piece[]) : read)

type EvidenceOf = (q: Question) => Judgement['evidence']
const inScope = questions.filter((q) => q.inScope)

/** Only questions that have evidence in the collection can be found or missed. */
function scoresOf(runs: Map<string, Run>, evidenceOf: EvidenceOf): Scores {
  return Object.fromEntries(
    inScope.flatMap((q) => {
      const evidence = evidenceOf(q)
      const run = runs.get(q.id)!
      return evidence.length
        ? [
            [
              q.id,
              { ...scoreRanking(run.ranking, evidence), ...scoreRead(asText(run.read), evidence) },
            ],
          ]
        : []
    })
  )
}

/** What nobody has read counts as wrong above; here is how much of it there is, for the questions with judgements. */
function unjudged(runs: Map<string, Run>) {
  const read = inScope.filter((q) => judgements[q.id])
  const share = (passagesOf: (run: Run) => Passage[]) => {
    const all = read.flatMap((q) => passagesOf(runs.get(q.id)!).map((p) => judges.get(q.id)!(p)))
    return `${all.filter((x) => !x).length} of ${all.length}`
  }
  return {
    'unjudged in the first 5': share((r) => r.ranking.slice(0, 5)),
    'unjudged in the first 10': share((r) => r.ranking.slice(0, 10)),
    'unjudged in what is read': share((r) => r.read),
    'questions with judgements': `${read.length} of ${inScope.length}`,
  }
}

/** How well the best similarity tells questions the collection should not answer from the others. */
function falseRetrieval(runs: Map<string, Run>, evidenceOf: EvidenceOf) {
  const top = (list: Question[]) => list.map((q) => runs.get(q.id)!.top).sort((a, b) => a - b)
  const answered = top(inScope.filter((q) => evidenceOf(q).length))
  const out = questions.filter((q) => !q.inScope)
  const wrong = top(out)
  const pairs = answered.flatMap((a) => wrong.map((b) => (a > b ? 1 : a === b ? 0.5 : 0)))
  const line = answered[Math.floor(answered.length * 0.05)] ?? NaN
  return {
    'out of scope': out.length,
    'the coach searched for': out.filter((q) => q.queries?.length).length,
    'best similarity, out of scope (median, highest)': `${fixed(wrong[wrong.length >> 1] ?? NaN)}, ${fixed(wrong.at(-1) ?? NaN)}`,
    'best similarity, with evidence (lowest, median)': `${fixed(answered[0] ?? NaN)}, ${fixed(answered[answered.length >> 1] ?? NaN)}`,
    'chance that the right one is higher': fixed(mean(pairs)),
    'out of scope above the lowest 5% of the others': wrong.filter((x) => x >= line).length,
  }
}

/** `asTyped` is the same search with the user's words: when that reads an answer, the planner's query was the loss. */
function causeOf(
  q: Question,
  run: Run,
  asTyped: Run,
  corpus: Corpus,
  evidence: Judgement['evidence']
): string {
  const answers = evidence.filter((e) => e.grade === 2)
  if (!evidence.length)
    return judgements[q.id] ? '7 no evidence in the collection' : '8 not judged yet'
  if (!answers.length) return '6 the collection only helps, no answer'
  const isHeld = (list: Passage[]) => list.some((p) => answers.some((e) => holds(p, e)))
  if (isHeld(asText(run.read)))
    return q.queries?.length ? '0 read' : '0 read, if the coach had searched'
  if (isHeld(asTyped.read))
    return '1 the words of the user find it, the query of the planner does not'
  if (isHeld(run.given)) return '2 found, cut by the limit'
  if (isHeld(run.ranking)) return '3 found, ranked too low'
  if (!isHeld(corpus.passages)) return '5 split between passages, or not in this index'
  return '4 not found by either search'
}

/** Two effects of a larger collection: questions that get evidence, and evidence that is pushed down. */
function bySize(corpus: Corpus, sizes: Record<string, string[]>) {
  const names = Object.keys(sizes)
  const results = names.map((name) => {
    const sources = new Set(sizes[name])
    const has = (q: Question) => judgementOf(q).evidence.filter((e) => sources.has(e.source))
    const runs = search(corpus, settings, args, sources)
    return {
      name,
      sources,
      has,
      runs,
      passages: corpus.passages.filter((p) => sources.has(p.source)).length,
    }
  })
  const first = results[0]!
  const measures = [
    'hit@1',
    'hit@3',
    'hit@5',
    'hit@8',
    'hit@10',
    'recall@5',
    'recall@10',
    'mrr',
    'ndcg@5',
    'ndcg@10',
    'read hit',
    'read recall',
  ]
  const answered = (r: (typeof results)[number], q: Question) => r.has(q).some((e) => e.grade === 2)
  const print = (title: string, row: (r: (typeof results)[number]) => string) =>
    console.log(`  ${title.padEnd(44)}${results.map((r) => row(r).padStart(10)).join('')}`)

  console.log()
  print('works', (r) => r.name)
  print('passages', (r) => String(r.passages))
  print('questions with an answer in the collection', (r) =>
    String(inScope.filter((q) => answered(r, q)).length)
  )
  print('unjudged in what is read', (r) => {
    const read = inScope
      .filter((q) => judgements[q.id])
      .flatMap((q) => r.runs.get(q.id)!.read.map((p) => judges.get(q.id)!(p)))
    return `${Math.round((100 * read.filter((x) => !x).length) / read.length)}%`
  })
  print('best similarity, out of scope (median)', (r) => {
    const top = questions
      .filter((q) => !q.inScope)
      .map((q) => r.runs.get(q.id)!.top)
      .sort((a, b) => a - b)
    return fixed(top[top.length >> 1] ?? NaN)
  })
  console.log('\nEvery question with evidence in that size')
  const all = results.map((r) => scoresOf(r.runs, r.has))
  for (const name of measures)
    print(name, (r) => fixed(mean(column(all[results.indexOf(r)]!, name))))
  const read = (r: (typeof results)[number], q: Question) =>
    scoreRead(r.runs.get(q.id)!.read, r.has(q))['read hit'] === 1
  console.log('\nAll in-scope questions: an answer is there and is read')
  print('share', (r) => fixed(mean(inScope.map((q) => (answered(r, q) && read(r, q) ? 1 : 0)))))
  const gained = (r: (typeof results)[number]) =>
    inScope.filter((q) => answered(r, q) && !answered(first, q))
  console.log(`\nEffect 1: questions with no answer in ${first.name} works`)
  print('get one', (r) => String(gained(r).length))
  print('and it is read', (r) => String(gained(r).filter((q) => read(r, q)).length))
  console.log(
    `\nEffect 2: the evidence of ${first.name} works alone, pushed down by the new passages`
  )
  const old = results.map((r) => scoresOf(r.runs, first.has))
  for (const name of measures)
    print(name, (r) => fixed(mean(column(old[results.indexOf(r)]!, name))))
  print('same questions, new evidence counted: read hit', (r) =>
    fixed(mean(Object.keys(old[0]!).map((id) => all[results.indexOf(r)]![id]!['read hit']!)))
  )
  results.slice(1).forEach((r) => {
    console.log(`\n${r.name} against ${first.name}, only the evidence of ${first.name}`)
    difference(old[results.indexOf(r)]!, old[0]!)
  })
}

function byGroup(scores: Scores, evidenceOf: EvidenceOf) {
  const kinds: [string, (q: Question) => string][] = [
    ['By area', (q) => AREAS[q.topic] ?? 'no area'],
    ['By wording', (q) => q.style],
  ]
  for (const [title, kindOf] of kinds) {
    const groups = new Map<string, Question[]>()
    for (const q of inScope) groups.set(kindOf(q), [...(groups.get(kindOf(q)) ?? []), q])
    for (const [group, list] of [...groups].sort()) {
      const own = Object.fromEntries(
        list.flatMap((q) => (scores[q.id] ? [[q.id, scores[q.id]!]] : []))
      )
      const answered = list.filter((q) => evidenceOf(q).some((e) => e.grade === 2))
      table(
        `${title}: ${group}, ${list.length} questions, ${answered.length} with an answer, ${Object.keys(own).length} with evidence`,
        Object.fromEntries(
          ['hit@5', 'recall@10', 'ndcg@10', 'read hit', 'read recall'].map((n) => [
            n,
            withInterval(column(own, n)),
          ])
        )
      )
    }
  }
}

function main() {
  const started = performance.now()
  const corpus = readCorpus(args.index)
  const known = new Set(Object.values(judgements).flatMap((j) => j.evidence))
  const hash = (file: string) =>
    createHash('sha256').update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex')
  console.log(
    `${split}: ${inScope.length} questions in scope, ${questions.length - inScope.length} out of scope, ${known.size} pieces of evidence`
  )
  if (split === 'test') {
    console.log(
      `TEST PART. Open it once for a final candidate and write that down in docs/rag-improvement.md.`
    )
    console.log(`questions ${hash(questionsFile('test'))}`)
    if (known.size) console.log(`judgements ${hash(judgementsFile('test'))}`)
  }
  console.log(
    `${args.index ?? 'shipped index'}: ${corpus.passages.length} passages, ${corpus.model}; ${JSON.stringify(settings)}, ${args.query} queries${args.rankings ? `, order of ${args.rankings}` : ''}`
  )

  if (args.sizes) {
    bySize(corpus, readSizes(args.sizes, new Set(corpus.passages.map((p) => p.source))))
    return console.log(`\n${((performance.now() - started) / 1000).toFixed(1)} s`)
  }

  const runs = search(corpus, settings, args)
  const evidenceOf = evidenceIn(corpus)
  const scores = scoresOf(runs, evidenceOf)
  const names = Object.keys(Object.values(scores)[0] ?? {})
  const reads = inScope.map((q) => runs.get(q.id)!.read)
  table(
    `Scores of the ${Object.keys(scores).length} questions with evidence`,
    Object.fromEntries(names.map((n) => [n, withInterval(column(scores, n))]))
  )
  if (args.groups) byGroup(scores, evidenceOf)
  table('What the model reads', {
    'passages (mean, fewest, most)': `${fixed(mean(reads.map((r) => r.length)), 1)}, ${Math.min(...reads.map((r) => r.length))}, ${Math.max(...reads.map((r) => r.length))}`,
    'characters (mean)': Math.round(
      mean(reads.map((r) => r.reduce((n, p) => n + p.text.length, 0)))
    ),
  })
  table('Not judged, counted as wrong', unjudged(runs))
  table('Out of scope', falseRetrieval(runs, evidenceOf))

  const typed = args.rankings ? runs : search(corpus, settings, { ...args, query: 'user' })
  const causes = new Map<string, Question[]>()
  for (const q of inScope) {
    const cause = causeOf(q, runs.get(q.id)!, typed.get(q.id)!, corpus, evidenceOf(q))
    causes.set(cause, [...(causes.get(cause) ?? []), q])
  }
  table(
    'Is an answer read, and if not why',
    Object.fromEntries([...causes].sort().map(([cause, list]) => [cause, list.length]))
  )
  // Reading the misses of the test part would be tuning on it.
  if (args.causes && split === 'dev') {
    for (const [cause, list] of [...causes].sort()) {
      if (!cause.startsWith('0 read'))
        console.log(
          `\n${cause}\n${list.map((q) => `  ${q.id} ${q.question}  <- ${queriesOf(q, args.query).join(' + ')}`).join('\n')}`
        )
    }
  }

  if (args.save)
    writeFileSync(args.save, JSON.stringify({ split, settings, scores }, null, 1) + '\n')
  const isShipped =
    !args.index &&
    !args.rankings &&
    args.query === 'coach' &&
    JSON.stringify(settings) === JSON.stringify(SHIPPED)
  if (args.against && args.against !== 'shipped') {
    const other = JSON.parse(readFileSync(args.against, 'utf8')) as {
      split: string
      scores: Scores
    }
    if (other.split !== split) throw new Error(`${args.against} is of the ${other.split} part`)
    difference(scores, other.scores)
  } else if (!isShipped) {
    const shipped = readCorpus()
    difference(scores, scoresOf(search(shipped, SHIPPED, { query: 'coach' }), evidenceIn(shipped)))
  }
  console.log(`\n${((performance.now() - started) / 1000).toFixed(1)} s`)
}

main()
