#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * The second series of experiments, docs/rag-experiments-2.md. No key, no network.
 *
 *   npx tsx lib/ai/eval/retrieval/series2.ts evidence --data <folder>
 *     is every quote found again in every cut?
 *   ... pool --data <folder> --base <index> [--todo <file>]
 *     how many passages nobody has read yet. Prints no score.
 *   ... run --data <folder> --base <index> [--only <part of a name>] [--labels <file>]
 *     every setting against the base, on the development questions
 *   ... chroma --data <folder>                          A and B on Chroma's PubMed part
 *   ... nfcorpus --data <folder> --beir <nfcorpus> --base <its index>       C, D and E on NFCorpus
 *
 * --data is the folder of rag/scripts/cut_experiment.py, with what embed_experiment.py made of it.
 * --base is the stored index of the base. A setting whose vectors are not made yet is left out and named.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  fromBase64,
  readCorpus,
  readJudgements,
  readQuestions,
  readVectors,
  textKey,
  textsByKey,
  type Corpus,
  type Judgements,
  type Passage,
} from './data'
import { readBeir, scoreList } from './nfcorpus'
import {
  baseSearch,
  CANDIDATES,
  LIMIT,
  ordered,
  readings,
  searches,
  shareRead,
  verdict,
  type Asked,
  type Find,
} from './parts'
import { readUnder, searchedAs } from './rank'
import { difference, fixed, withInterval, type Scores } from './report'
import {
  holds,
  joined,
  mean,
  scoreRanking,
  scoreRead,
  stillToRead,
  wasJudged,
  type Piece,
} from './score'

const SMALL = 'Qwen3-Embedding-0.6B/dim-1024'
const LARGE = 'Qwen3-Embedding-4B/dim-2560'
const CUTS = ['headings', 'paragraphs', 'semantic', 'overlap-0', 'overlap-360']
const CARRIED = ['title', 'context']
/** One search alone is judged and compared this deep, everything else to the end. */
const ALONE = 8_000
/** Above this many pairs nothing is written: the protocol has to be changed first. */
const MOST = 6_500
const isAlone = (name: string) => /alone$/.test(name)

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    base: { type: 'string' },
    beir: { type: 'string' },
    only: { type: 'string', default: '' },
    labels: { type: 'string' },
    todo: { type: 'string' },
  },
})
if (!args.data) throw new Error('--data is needed')
const data = args.data

const readJson = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T
const piecesOf = (folder: string) =>
  readFileSync(join(folder, 'passages.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Piece)

/** An index with the vectors of its queries, or nothing when it is not made yet. */
function readIndex(folder: string) {
  if (!existsSync(join(folder, 'vectors.bin'))) return
  const { vectors, model, dim } = readVectors(join(folder, 'query-vectors.json'))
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
type Index = NonNullable<ReturnType<typeof readIndex>>

/** The question with its vector, and with what the small model wrote when that is there. */
function asker() {
  const index = readIndex(join(data, 'queries', SMALL))
  const file = join(data, 'queries/variants.json')
  if (!index || !existsSync(file)) return
  const written = readJson<Record<string, { wordings: string[]; hyde: string }>>(file)
  const row = new Map(index.corpus.passages.map((p, i) => [p.id, i]))
  return (question: string): Partial<Asked> => {
    const own = written[textKey(question)]
    if (!own) return {}
    const { vectors, dim } = index.corpus
    const at = row.get(textKey(question))! * dim
    return {
      wordings: own.wordings.map((query) => ({ query, vector: index.vectorOf(query) })),
      hyde: vectors.subarray(at, at + dim),
    }
  }
}

// --- Our own questions --------------------------------------------------------

interface Setting {
  name: string
  /** For each question what is found, best first. */
  order: Piece[][]
  limit: number
  /** Milliseconds for one search. */
  time?: number
}

function ownTest() {
  const shipped = readCorpus()
  const inIndex = new Set(shipped.passages.map((p) => p.source))
  const judged = args.labels ? readJson<Judgements>(args.labels) : readJudgements('dev')
  const textOf = textsByKey(shipped)
  const keys = new Map(shipped.passages.map((p) => [p.id, textKey(p.text)]))
  const questions = readQuestions('dev')
    .filter((q) => q.inScope)
    .map((q) => {
      const { seen, evidence } = judged[q.id]!
      const read = new Set(seen)
      const known = new Map<string, boolean>()
      const judge = wasJudged(judged[q.id]!, (p) => textKey(p.text), textOf)
      return {
        id: q.id,
        question: q.question,
        query: searchedAs(q)[0]!,
        evidence: evidence.filter((e) => inIndex.has(e.source)),
        seen: (p: Passage) => read.has(keys.get(p.id)!),
        // The same piece comes back in most settings.
        judged: (p: Passage) => {
          if (!known.has(p.text)) known.set(p.text, judge(p))
          return known.get(p.text)!
        },
      }
    })
  return { shipped, questions }
}

/** Milliseconds for one search. The vectors are copied, because the similarities of a known one are kept. */
function timeOf(find: Find, asked: Asked[]): number {
  const fresh = asked.slice(0, 25).map((a) => ({
    ...a,
    vector: a.vector.slice(),
    wordings: a.wordings?.map((w) => ({ ...w, vector: w.vector.slice() })),
  }))
  fresh.slice(0, 5).forEach((a) => find(a, CANDIDATES))
  const from = performance.now()
  fresh.slice(5).forEach((a) => find(a, CANDIDATES))
  return (performance.now() - from) / (fresh.length - 5)
}

function settings(questions: { question: string; query: string }[]): Setting[] {
  if (!args.base) throw new Error('--base is needed')
  const base = readIndex(args.base)
  if (!base) throw new Error(`${args.base} is no index`)
  const all: Setting[] = []
  const missing: string[] = []
  const variants = asker()
  const wanted = (name: string) =>
    name === 'base' || name === 'base, vectors alone' || name.includes(args.only)

  function add(name: string, index: Index, find: Find) {
    if (!wanted(name)) return
    const asked = questions.map(({ question, query }): Asked => ({
      query,
      vector: index.vectorOf(query),
      ...variants?.(question),
    }))
    if (name.startsWith('E ') && !asked.every((a) => a.wordings && a.hyde)) {
      missing.push(name)
      return
    }
    const time = positionals[0] === 'run' ? timeOf(find, asked) : undefined
    const order = asked.map((a) => ordered(find, a) as Piece[])
    all.push({ name, order, limit: LIMIT, time })
  }

  for (const [name, find] of Object.entries(searches(base.corpus))) add(name, base, find)
  for (const [name, { gather, limit }] of Object.entries(readings(base.corpus.passages)))
    if (wanted(name))
      all.push({ name, order: all[0]!.order.map((l) => gather(l) as Piece[]), limit })
  const others: [name: string, folder: string][] = [
    ...CUTS.map((cut): [string, string] => [`A ${cut}`, join(cut, SMALL)]),
    ...CARRIED.map((what): [string, string] => [`B ${what}`, join(what, SMALL)]),
    ['base again', join('base', SMALL)],
    ['target', join('base', LARGE)],
  ]
  for (const [name, folder] of others) {
    if (!wanted(name)) continue
    const index = readIndex(join(data, folder))
    if (!index) {
      missing.push(name)
      continue
    }
    const { joined: both, alone } = baseSearch(index.corpus)
    add(name, index, both)
    add(`${name}, vectors alone`, index, alone)
  }
  if (missing.length) console.log(`Not made yet: ${missing.join(', ')}`)
  return all
}

/** The passages of today around the pieces that nobody has read. */
function toRead(test: ReturnType<typeof ownTest>) {
  // Every cut names the passages of today, so their places come from the pieces of `today`.
  const today = Map.groupBy(piecesOf(join(data, 'today')), (p) => p.source)
  return (piece: Piece, i: number) => {
    const q = test.questions[i]!
    return stillToRead(piece, q.judged, today.get(piece.source)!, q.seen)
  }
}

function pool() {
  const test = ownTest()
  const all = settings(test.questions)
  const open = toRead(test)
  const memory = new Map<string, string[]>()
  const pairs = (setting: Setting, limit: number) =>
    setting.order.flatMap((list, i) =>
      (readUnder(Math.min(limit, setting.limit), list) as Piece[]).flatMap((piece) => {
        const key = `${i} ${piece.source} ${piece.at.join()}`
        if (!memory.has(key))
          memory.set(
            key,
            open(piece, i).map((p) => `${test.questions[i]!.id} ${p.id}`)
          )
        return memory.get(key)!
      })
    )
  const own = all.map((s) => new Set(pairs(s, isAlone(s.name) ? ALONE : LIMIT)))
  const times = new Map<string, number>()
  own.forEach((set) => set.forEach((pair) => times.set(pair, (times.get(pair) ?? 0) + 1)))
  console.log('Pairs to read, and of them those that no other setting finds')
  all.forEach((s, i) => {
    const only = [...own[i]!].filter((pair) => times.get(pair) === 1).length
    console.log(
      `  ${s.name.padEnd(32)} ${String(own[i]!.size).padStart(5)} ${String(only).padStart(5)}`
    )
  })
  console.log(`All together: ${times.size} pairs, at most ${MOST}`)
  if (!args.todo) return
  if (times.size > MOST) throw new Error('Too many pairs: nothing is written')
  const lists: Record<string, string[]> = {}
  for (const pair of times.keys()) {
    const [id, passage] = pair.split(' ') as [string, string]
    ;(lists[id] ??= []).push(passage)
  }
  writeFileSync(args.todo, JSON.stringify(lists))
}

function run() {
  const test = ownTest()
  const open = toRead(test)
  function measure(order: Piece[][], limit: number) {
    const read = order.map((list) => readUnder(limit, list) as Piece[])
    const scores: Scores = {}
    test.questions.forEach((q, i) => {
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
  const all = settings(test.questions)
  const bases = new Map<string, Scores>()
  /** The scores of the base at the same length: its vectors alone, or for D what it would replace. */
  const baseOf = (name: string, limit: number) => {
    const own = isAlone(name) && !name.startsWith('D ') ? 'base, vectors alone' : 'base'
    const key = `${own} ${limit}`
    if (!bases.has(key))
      bases.set(key, measure(all.find((s) => s.name === own)!.order, limit).scores)
    return bases.get(key)!
  }
  for (const { name, order, limit, time } of all)
    for (const at of isAlone(name) ? [ALONE, LIMIT] : [limit]) {
      const { scores, unread, chars } = measure(order, at)
      const before = baseOf(name, isAlone(name) ? at : LIMIT)
      const deltas = (x: string) =>
        Object.keys(before).map((id) => scores[id]![x]! - before[id]![x]!)
      const of = (x: string) =>
        `${x} ${fixed(mean(Object.values(scores).map((s) => s[x]!)))} ${withInterval(deltas(x))}`
      // Ten places hold other amounts of text there.
      const ranks = name.startsWith('A ') || name === 'F neighbours' ? '' : `  ${of('ndcg@10')}`
      // Deeper than it was judged, one search alone is only shown.
      const says =
        isAlone(name) && at !== ALONE
          ? 'only shown'
          : verdict(deltas('read recall'), deltas('read hit'))
      const cost = time === undefined ? '' : `, ${fixed(time, 1)} ms`
      console.log(
        `${name.padEnd(32)} ${String(at).padStart(5)}  ${of('read recall')}  ${of('read hit')}${ranks}  ${says}  ${Math.round(chars)} characters, ${fixed(unread * 100, 1)}% not judged${cost}`
      )
    }
}

// --- Are the quotes still there? ----------------------------------------------

function evidence() {
  const { questions } = ownTest()
  const quotes = questions.flatMap((q) => q.evidence)
  for (const name of ['today', 'base', ...CUTS]) {
    const works = Map.groupBy(piecesOf(join(data, name)), (p) => p.source)
    const whole = new Map([...works].map(([source, pieces]) => [source, joined(pieces)]))
    const lost = quotes.filter((e) => !whole.get(e.source)?.some((p) => holds(p, e)))
    const cut = quotes.filter((e) => !works.get(e.source)?.some((p) => holds(p, e)))
    console.log(
      `${name.padEnd(12)} ${quotes.length - lost.length} of ${quotes.length} quotes found again, ${cut.length} of them only in two pieces together`
    )
    for (const e of lost) console.log(`  lost: ${e.source} "${e.quote.slice(0, 100)}"`)
  }
}

// --- The public tests ---------------------------------------------------------

function chroma() {
  const folder = join(data, 'chroma')
  const questions = readJson<{ question: string; evidence: [number, number][] }[]>(
    join(folder, 'questions.json')
  )
  const all: Record<string, Scores> = {}
  for (const name of readdirSync(folder)) {
    const index = readIndex(join(folder, name, SMALL))
    if (!index) continue
    const { joined: both, alone } = baseSearch(index.corpus)
    for (const [how, find] of [
      [name, both],
      [`${name}, vectors alone`, alone],
    ] as const)
      all[how] = Object.fromEntries(
        questions.map(({ question, evidence }) => {
          const asked = { query: question, vector: index.vectorOf(question) }
          const read = readUnder(6_000, ordered(find, asked)) as Piece[]
          const places = read.map((p): [number, number] => [p.at[0], p.at[0] + p.text.length])
          return [question, { 'share read': shareRead(places, evidence) }]
        })
      )
  }
  if (!all.base) throw new Error('The base is not embedded yet')
  for (const [name, scores] of Object.entries(all)) {
    console.log(`\n${name}: ${fixed(mean(Object.values(scores).map((s) => s['share read']!)))}`)
    difference(scores, name.endsWith('alone') ? all['base, vectors alone']! : all.base)
  }
}

function nfcorpus() {
  if (!args.beir || !args.base) throw new Error('--beir and --base are needed')
  const beir = readBeir(args.beir)
  const index = readIndex(args.base)!
  const variants = asker()
  const labels = [...beir.labels('test')]
  let before: Scores | undefined
  for (const [name, find] of Object.entries(searches(index.corpus))) {
    if (name !== 'base' && !name.includes(args.only)) continue
    const asked = labels.map(([id]): Asked => {
      const query = beir.queries.get(id)!
      return { query, vector: index.vectorOf(query), ...variants?.(query) }
    })
    if (name.startsWith('E ') && !asked.every((a) => a.wordings && a.hyde)) continue
    const scores: Scores = Object.fromEntries(
      labels.map(([id, wanted], i) => {
        const list = find(asked[i]!, 100).map((h) => h.passage.id)
        const { 'ndcg@10': ndcg, 'recall@10': recall } = scoreList(list, wanted)
        return [id, { 'ndcg@10': ndcg, 'recall@10': recall }]
      })
    )
    before ??= scores
    const all = Object.values(scores)
    console.log(
      `\n${name}: nDCG@10 ${fixed(mean(all.map((s) => s['ndcg@10']!)), 4)}, recall@10 ${fixed(mean(all.map((s) => s['recall@10']!)), 4)}`
    )
    difference(scores, before)
  }
}

const task = { evidence, pool, run, chroma, nfcorpus }[positionals[0] ?? '']
if (!task) throw new Error('Say evidence, pool, run, chroma or nfcorpus')
task()
