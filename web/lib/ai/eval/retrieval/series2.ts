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
 *     every setting against the base, on the development questions, and the winner of each part. Saves the
 *     scores by question (--save). --shared <labels>: only questions that have evidence there too.
 *     --whole "one|other": searches alone that were judged to the end
 *     --together: both combinations of G and their parts too, also for pool
 *   ... compare --data <folder> --scores <file,...> --names "one|other"
 *     two systems on the same questions, for the combinations and the target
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
  type Asked,
  type Find,
} from './parts'
import {
  against,
  baseOf,
  better,
  beyondSum,
  both,
  COMBINED,
  COSTS,
  highest,
  isAlone,
  paired,
  verdict,
  winner,
  type Candidate,
} from './decide'
import { readUnder, searchedAs } from './rank'
import { COMBINATIONS, folderOf, takenOut, together, type Parts } from './together'
import { difference, fixed, type Scores } from './report'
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
const MOST = 7_500

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    base: { type: 'string' },
    beir: { type: 'string' },
    only: { type: 'string', default: '' },
    labels: { type: 'string' },
    shared: { type: 'string' },
    together: { type: 'boolean', default: false },
    whole: { type: 'string', default: '' },
    save: { type: 'string' },
    scores: { type: 'string' },
    names: { type: 'string' },
    todo: { type: 'string' },
  },
})
if (!args.data) throw new Error('--data is needed')
const data = args.data

/** Searches alone that were judged to the end since, so that they can win D: see the protocol. */
// Some names hold a comma, so they are parted by | as for --names.
const whole = args.whole.split('|')
const depthOf = (name: string) => (isAlone(name) && !whole.includes(name) ? ALONE : LIMIT)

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
  const also = args.shared ? readJson<Judgements>(args.shared) : undefined
  const textOf = textsByKey(shipped)
  const keys = new Map(shipped.passages.map((p) => [p.id, textKey(p.text)]))
  const questions = readQuestions('dev')
    .filter((q) => q.inScope)
    .map((q) => {
      const { seen, evidence } = judged[q.id]!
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
  // Only when asked for, so that no score of theirs is seen before their labels are there.
  for (const [name, parts] of args.together ? Object.entries(COMBINATIONS) : []) {
    const both: [string, Parts][] = [
      [name, parts],
      ...takenOut(parts).map((out): [string, Parts] => [`${name} without ${out.part}`, out.parts]),
    ]
    for (const [which, own] of both) {
      if (!wanted(which)) continue
      const folder = folderOf(own)
      // The base's pieces come from the stored index, as in C, D and E.
      const index = folder === 'base' ? base : readIndex(join(data, folder, SMALL))
      if (!index || !variants) missing.push(which)
      else add(which, index, together(index.corpus, own))
    }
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
  const own = all.map((s) => new Set(pairs(s, depthOf(s.name))))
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
  const counted = test.questions.filter((q) => q.evidence.length).length
  console.log(
    `Means over ${counted} of ${test.questions.length} questions: the others have no evidence`
  )
  /** Scores by question, by setting and characters read. */
  const saved: Record<string, Record<string, Scores>> = {}
  const rows = all.flatMap(({ name, order, limit, time }) => {
    const depths = isAlone(name) ? [...new Set([depthOf(name), ALONE, LIMIT])] : [limit]
    return depths.map((at) => {
      const measured = measure(order, at)
      ;(saved[name] ??= {})[at] = measured.scores
      return { name, at, time, ...measured }
    })
  })
  // One search alone is compared at its own length, a shorter text with the whole base.
  const baseAt = (name: string, at: number) => {
    const own = baseOf(name)
    if (isAlone(name) && !saved[own]![at])
      saved[own]![at] = measure(all.find((s) => s.name === own)!.order, at).scores
    return saved[own]![isAlone(name) ? at : LIMIT]!
  }
  for (const { name, at, time, scores, unread, chars } of rows) {
    const before = baseAt(name, at)
    const of = (x: string) => {
      const d = paired(scores, before, x)
      const own = mean(Object.values(scores).map((s) => s[x]!))
      return `${x} ${fixed(own)} ${fixed(d.mean)} [${fixed(d.low)}, ${fixed(d.high)}]`
    }
    // Ten places hold other amounts of text there.
    const ranks = /^(A |G 2|F neighbours)/.test(name) ? '' : `  ${of('ndcg@10')}`
    // Deeper than it was judged, one search alone is only shown.
    const says = isAlone(name) && at !== depthOf(name) ? 'only shown' : verdict(scores, before)
    const cost = time === undefined ? '' : `, ${fixed(time, 1)} ms`
    console.log(
      `${name.padEnd(32)} ${String(at).padStart(5)}  ${of('read recall')}  ${of('read hit')}${ranks}  ${says}  ${Math.round(chars)} characters, ${fixed(unread * 100, 1)}% not judged${cost}`
    )
  }
  const file = args.save ?? join(data, 'scores.json')
  writeFileSync(file, JSON.stringify({ labels: args.labels ?? 'all', questions: counted, saved }))
  console.log(`\nScores by question: ${file}`)
  if (!args.only) winners(saved)
  if (['G 1', 'G 2', 'target'].every((name) => saved[name])) combined(saved)
}

/** The winner of each part, by the rule of the protocol. */
function winners(saved: Record<string, Record<string, Scores>>) {
  console.log('\nWinners')
  const base = saved.base![LIMIT]!
  for (const [part, costs] of Object.entries(COSTS)) {
    const names = Object.keys(costs).filter((name) => name !== 'base')
    const missing = names.filter((name) => !saved[name])
    if (missing.length) {
      console.log(`  ${part}: not decided, ${missing.join(', ')} not made yet`)
      continue
    }
    const candidate = (name: string): Candidate => {
      const at = isAlone(name) ? depthOf(name) : Number(Object.keys(saved[name]!)[0])
      const scores = saved[name]![at]!
      let says = verdict(scores, saved[baseOf(name)]![isAlone(name) ? at : LIMIT]!)
      // It has to hold at both lengths.
      if (isAlone(name) && at === LIMIT)
        says = both(says, verdict(saved[name]![ALONE]!, saved[baseOf(name)]![ALONE]!))
      if (part === 'C') {
        const alone = `${name}, vectors alone`
        says = both(says, verdict(saved[alone]![ALONE]!, saved[baseOf(alone)]![ALONE]!))
        console.log(`    ${name}: ${says}, from both rows`)
      }
      return { name, cost: costs[name]!, says, scores }
    }
    const all = names.map(candidate)
    // One search alone is judged to 8,000 characters only and cannot be set beside the others.
    const short = all.filter((c) => isAlone(c.name) && depthOf(c.name) < LIMIT)
    const rest = all.filter((c) => !short.includes(c))
    const own: Candidate = { name: 'base', cost: costs.base!, says: 'not worse', scores: base }
    const { name, why } = winner(rest, own)
    console.log(`  ${part}: ${name}, ${why}. Highest read recall: ${highest([own, ...rest])}`)
    const gained = rest.some((c) => c.says === 'gain')
    const open = short.filter((c) => c.says === 'gain' || (c.says === 'not worse' && !gained))
    if (open.length)
      console.log(
        `    but first judge to the end, then add --whole "${open.map((c) => c.name).join('|')}"`
      )
  }
}

/** G1 and G2, for both combinations. The parts of the better one are what counts. */
function combined(saved: Record<string, Record<string, Scores>>) {
  const at = (name: string) => saved[name]![LIMIT]!
  const [base, target] = [at('base'), at('target')]
  const line = (d: { mean: number; low: number; high: number }) =>
    `${fixed(d.mean)} [${fixed(d.low)}, ${fixed(d.high)}]`
  const [one, two] = Object.keys(COMBINATIONS).map((name): Candidate => ({
    name,
    cost: COMBINED[name]!,
    says: verdict(at(name), base),
    scores: at(name),
  })) as [Candidate, Candidate]
  console.log(`\nTogether. G 2 less G 1: ${line(paired(two.scores, one.scores))}`)
  console.log(`The better one: ${better(one, two)}`)
  for (const { name, says, scores } of [one, two]) {
    console.log(`\n${name}: ${line(paired(scores, base))} against the base, ${says}`)
    console.log(`  less the target ${line(paired(scores, target))}, ${against(scores, target)}`)
    const parts = takenOut(COMBINATIONS[name]!)
    if (!parts.every(({ part, alone }) => saved[`${name} without ${part}`] && saved[alone]))
      continue
    for (const { part, alone } of parts)
      console.log(
        `  ${alone.padEnd(18)} its loss when taken out ${line(paired(scores, at(`${name} without ${part}`)))}, its gain alone ${line(paired(at(alone), base))}`
      )
    const more = beyondSum(
      scores,
      base,
      parts.map(({ alone }) => at(alone))
    )
    const sums =
      more.high < 0
        ? 'less than the sum'
        : more.low > 0
          ? 'more than the sum'
          : 'no difference to the sum shown'
    console.log(`  the gain less the sum of the gains alone ${line(more)}: ${sums}`)
  }
}

/** Two systems of one file of scores, or of two: for the combinations (G1) and the target (G3). */
function compare() {
  const [one, other] = args.names?.split('|') ?? []
  const files = (args.scores ?? '').split(',').filter(Boolean)
  if (!one || !other || !files.length)
    throw new Error('--scores <file,...> and --names "one|other" are needed')
  const all = files.map((f) => readJson<{ saved: Record<string, Record<string, Scores>> }>(f).saved)
  const find = (name: string) => {
    const found = all.find((saved) => saved[name]?.[LIMIT])
    if (!found) throw new Error(`No scores of "${name}" at ${LIMIT} characters`)
    return found[name]![LIMIT]!
  }
  const [a, b] = [find(one), find(other)]
  for (const measure of ['read recall', 'read hit']) {
    const d = paired(a, b, measure)
    console.log(
      `${measure}: ${one} less ${other} ${fixed(d.mean)} [${fixed(d.low)}, ${fixed(d.high)}] on ${d.questions} questions`
    )
  }
  const { low, high } = paired(a, b)
  console.log(
    low <= 0 && high >= 0 ? 'No difference shown: the cheaper one' : 'A difference is shown'
  )
  console.log(`If ${other} is the target: ${against(a, b)}`)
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
    difference(scores, all[baseOf(name)]!)
  }
}

function nfcorpus() {
  if (!args.beir || !args.base) throw new Error('--beir and --base are needed')
  const beir = readBeir(args.beir)
  const index = readIndex(args.base)!
  const variants = asker()
  const labels = [...beir.labels('test')]
  const all: Record<string, Scores> = {}
  for (const [name, find] of Object.entries(searches(index.corpus))) {
    if (!name.startsWith('base') && !name.includes(args.only)) continue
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
    all[name] = scores
    const own = Object.values(scores)
    console.log(
      `\n${name}: nDCG@10 ${fixed(mean(own.map((s) => s['ndcg@10']!)), 4)}, recall@10 ${fixed(mean(own.map((s) => s['recall@10']!)), 4)}`
    )
    difference(scores, all[baseOf(name)]!)
  }
}

const task = { evidence, pool, run, compare, chroma, nfcorpus }[positionals[0] ?? '']
if (!task) throw new Error('Say evidence, pool, run, compare, chroma or nfcorpus')
task()
