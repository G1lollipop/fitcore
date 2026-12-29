#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * The pooled judging of the retrieval test. Run it again after the collection grew: only passages
 * nobody has read for a question are shown. See docs/rag-improvement.md.
 *
 *   npx tsx lib/ai/eval/retrieval/pool.ts show --topics protein,creatine --out <sheet.txt>
 *   npx tsx lib/ai/eval/retrieval/pool.ts take --sheet <sheet.txt> --answers <answers.txt>
 *   npx tsx lib/ai/eval/retrieval/pool.ts agreement
 *
 * `show` puts together what several searches find first, shuffles it and writes the passages with
 * numbered sentences. It does not say which search found one, nor any score, only the questions to
 * judge it for. A line of the answers names a passage, a question, the grade and the sentences:
 *   P07 r012 2 4-5
 * `r012+` stands for a question that the passage was not shown for, but does speak to.
 * A 0 needs no sentences. What is not named holds nothing for its questions. `take` stores the
 * sentences word for word.
 *
 * Options of `show`: --split dev, --ids r001,r002, --index <folder>, --depth 5 (of each search),
 * --deep 10 (of the app's own), --rankings <file,...> (other searches: {"r001": ["passage id"]}),
 * --only (nothing but what --rankings names), --max 40 (passages in a sheet; the rest is left for the
 * next), --repeat 40 (passages judged before, drawn at random, to be judged again), --embed <query vectors of another model>, --judged
 * <folder,...> (other indexes that passages were judged in; the shipped one and --index always count).
 *
 * For a baseline, `show --first 10 --models <folder,...>` takes the first 10 of each search instead, by
 * the planner's queries as `run.ts` does: the app's own, its vectors alone, BM25 as the app does it and
 * without case and punctuation, and the vectors of each model (indexes of the same passages).
 *
 * --labels <file> reads and adds to another file of labels, for a rehearsal.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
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
  writeJudgements,
  type Corpus,
  type Evidence,
  type Grade,
  type Judgements,
  type Passage,
  type Question,
  type Split,
} from './data'
import {
  createSearcher,
  plainWords,
  searchedAs,
  SHIPPED,
  takeTurns,
  withPlainWords,
  type Hit,
} from './rank'
import { holds, randomNumbers, wasJudged } from './score'

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    split: { type: 'string', default: 'dev' },
    topics: { type: 'string' },
    ids: { type: 'string' },
    index: { type: 'string' },
    depth: { type: 'string', default: '5' },
    deep: { type: 'string', default: '10' },
    rankings: { type: 'string' },
    only: { type: 'boolean', default: false },
    max: { type: 'string', default: '40' },
    repeat: { type: 'string' },
    embed: { type: 'string' },
    judged: { type: 'string' },
    first: { type: 'string' },
    models: { type: 'string' },
    out: { type: 'string' },
    sheet: { type: 'string' },
    answers: { type: 'string' },
    labels: { type: 'string' },
  },
})
const split = args.split as Split
const labelsOf = (of: Split) => {
  if (!args.labels) return readJudgements(of)
  return existsSync(args.labels)
    ? (JSON.parse(readFileSync(args.labels, 'utf8')) as Judgements)
    : {}
}
const SMALL_WORDS =
  /\b(?:a|am|an|and|any|are|as|at|be|been|before|but|by|can|do|does|for|from|get|has|have|how|i|if|in|is|it|just|m|me|my|not|of|on|one|or|s|should|so|t|than|that|the|them|there|they|this|to|was|what|when|which|who|why|will|with|you|your)\b/g

/** Where each sentence starts and ends. The same text always gives the same numbers. */
function sentencesOf(text: string): [number, number][] {
  const spans: [number, number][] = []
  let from = 0
  for (const end of text.matchAll(
    /(?<!\b(?:et al|vs|i\.e|e\.g|Fig|approx|ca|no))[.!?]["”)\]]*(?=\s+[A-Z(“"])|\n+|$/g
  )) {
    const to = end.index + end[0].trimEnd().length
    const part = text.slice(from, to)
    if (part.trim()) spans.push([from + part.search(/\S/), to])
    from = to
  }
  return spans
}

/** For reading only: without cited works and the statistics in brackets, and rows of figures cut short. */
const shorter = (text: string) =>
  (text.replace(/[^\d.,±–|%()-]/g, '').length > text.length * 0.3 ? text.slice(0, 160) : text)
    .replace(/\s*\((?:[^()]*\b(?:19|20)\d\d[a-z]?\b[^()]*)\)/g, '')
    .replace(/\s*\((?:[^()]*(?:\bp\s*[=<>]|\bCI\b|\bSD\b|\bFig|\bTable|I2|et al)[^()]*)\)/gi, '')
    .replace(/\s*\[[\d\s,;–-]+\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')

const shuffled = <T>(items: T[], seed: number): T[] => {
  const next = randomNumbers(seed)
  return items
    .map((item) => [next(), item] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item)
}

/** The first `count` of each search on its own, for every question. */
function firstOfEach(corpus: Corpus, questions: Question[], count: number, models: string[]) {
  const app = createSearcher(corpus)
  const words = createSearcher(withPlainWords(corpus))
  const own = readVectors().vectors
  const searches: ((text: string) => Hit[])[] = [
    (text) => app.search(text, fromBase64(own[textKey(text)]!), SHIPPED),
    (text) => app.byVector(fromBase64(own[textKey(text)]!), count),
    (text) => app.byWords(text, count),
    (text) => words.byWords(plainWords(text), count),
    ...models.map((folder) => {
      const searcher = createSearcher(readCorpus(folder))
      const { vectors } = readVectors(join(folder, 'query-vectors.json'))
      return (text: string) => searcher.byVector(fromBase64(vectors[textKey(text)]!), count)
    }),
  ]
  const byId = new Map(corpus.passages.map((p) => [p.id, p]))
  return new Map(
    questions.map((q) => [
      q.id,
      searches.flatMap((search) =>
        takeTurns(
          searchedAs(q).map((text) => search(text).map((h) => byId.get(h.passage.id)!))
        ).slice(0, count)
      ),
    ])
  )
}

function show() {
  const corpus = readCorpus(args.index)
  const byKey = new Map(corpus.passages.map((p) => [textKey(p.text), p]))
  const byId = new Map(corpus.passages.map((p) => [p.id, p]))
  const judged = labelsOf(split)
  const again = readJudgements(split, 2)
  const ids = args.ids?.split(',')
  const topics = args.topics?.split(',')
  const questions = readQuestions(split).filter(
    (q) => q.inScope && (!ids || ids.includes(q.id)) && (!topics || topics.includes(q.topic))
  )
  /** Each passage with the questions it has to be read for. */
  const open = new Map<string, Set<string>>()
  const ask = (key: string, id: string) =>
    (open.get(key) ?? open.set(key, new Set()).get(key)!).add(id)

  if (args.repeat) {
    const pairs = questions.flatMap((q) =>
      (judged[q.id]?.seen ?? [])
        .filter((key) => byKey.has(key) && !again[q.id]?.seen.includes(key))
        .map((key) => [key, q.id] as const)
    )
    for (const [key, id] of shuffled(pairs, 7).slice(0, Number(args.repeat))) ask(key, id)
  } else {
    const searcher = createSearcher(corpus)
    const simpleWords = createSearcher(withPlainWords(corpus))
    const { vectors } = readVectors(args.embed)
    const others = (args.rankings?.split(',') ?? []).map(
      (file) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string[]>
    )
    const depth = Number(args.depth)
    const judgedTexts = textsByKey(
      readCorpus(),
      corpus,
      ...(args.judged?.split(',') ?? []).map((folder) => readCorpus(folder))
    )
    const formal =
      args.first &&
      firstOfEach(corpus, questions, Number(args.first), args.models?.split(',') ?? [])
    for (const q of questions) {
      const found: Passage[] = formal ? [...formal.get(q.id)!] : []
      for (const text of formal || args.only ? [] : new Set([...(q.queries ?? []), q.question])) {
        const vector = fromBase64(vectors[textKey(text)]!)
        // By every word of a whole sentence it finds interviews ("I", "my", "do"), so that is left out there.
        if (q.queries?.includes(text)) {
          found.push(
            ...searcher
              .search(text, vector, SHIPPED)
              .slice(0, Number(args.deep))
              .map((h) => h.passage),
            ...[0.3, 0.7].flatMap((weight) =>
              searcher
                .search(text, vector, { ...SHIPPED, weight })
                .slice(0, depth)
                .map((h) => h.passage)
            ),
            ...searcher.byWords(text, depth).map((h) => h.passage)
          )
        }
        found.push(
          ...searcher.byVector(vector, depth).map((h) => h.passage),
          ...simpleWords
            .byWords(plainWords(text).replace(SMALL_WORDS, ''), depth)
            .map((h) => byId.get(h.passage.id)!)
        )
      }
      for (const ranking of others)
        found.push(...(ranking[q.id] ?? []).slice(0, depth).map((id) => byId.get(id)!))
      const known = judged[q.id] ?? { seen: [], evidence: [] }
      const isJudged = wasJudged(
        // A list that names what is not read yet goes by the words alone: one known quote does not say
        // that the rest of the passage was read.
        args.only ? { ...known, evidence: [] } : known,
        (p) => textKey(p.text),
        judgedTexts
      )
      for (const passage of found) if (!isJudged(passage)) ask(textKey(passage.text), q.id)
    }
  }

  const sheet = shuffled([...open], 11).slice(0, Number(args.max))
  // Passages of one work together: a table or a result is easier to judge beside its text.
  sheet.sort(([a], [b]) => byKey.get(a)!.source.localeCompare(byKey.get(b)!.source))
  const asked = questions.filter((q) => sheet.some(([, forIds]) => forIds.has(q.id)))
  const head = asked.map((q: Question) => `${q.id} ${q.question}`).join('\n')
  const body = sheet.map(([key, forIds], i) => {
    const { text } = byKey.get(key)!
    const sentences = sentencesOf(text).map(
      ([from, to], n) => `${n + 1}|${shorter(text.slice(from, to))}`
    )
    return `=== P${String(i + 1).padStart(2, '0')} ${key} ${[...forIds].join(' ')}\n${sentences.join('\n')}`
  })
  writeFileSync(
    args.out!,
    `${args.repeat ? 'SECOND ' : ''}SHEET ${split}\n${head}\n\n${body.join('\n')}\n`
  )
  console.log(
    `${sheet.length} of ${open.size} passages, ${asked.length} of ${questions.length} questions, ${sheet.reduce((n, [, x]) => n + x.size, 0)} judgements`
  )
}

function take() {
  const sheet = readFileSync(args.sheet!, 'utf8')
  const round = sheet.startsWith('SECOND') ? 2 : 1
  const of = /SHEET (\w+)/.exec(sheet)![1] as Split
  const byKey = new Map(readCorpus(args.index).passages.map((p) => [textKey(p.text), p]))
  if (round === 2 && args.labels) throw new Error('A second reading has no other file')
  const judged = round === 1 ? labelsOf(of) : readJudgements(of, round)
  const shown = new Map(
    [...sheet.matchAll(/^=== (P\d+) (\w+) (.*)$/gm)].map(([, name, key, ids]) => [
      name!,
      { key: key!, ids: ids!.trim().split(' ') },
    ])
  )
  const known = new Set(readQuestions(of).map((q) => q.id))
  const found: { key: string; id: string; evidence: Evidence }[] = []
  for (const line of readFileSync(args.answers!, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue
    const [name = '', asked = '', grade, range = ''] = line.trim().split(/\s+/)
    const id = asked.replace('+', '')
    const item = shown.get(name)
    const [from = 0, to = from] = range.split('-').map(Number)
    if (!item || !known.has(id) || !(grade === '0' || (['1', '2'].includes(grade!) && from)))
      throw new Error(`Cannot read: ${line}`)
    if (asked === id && !item.ids.includes(id))
      throw new Error(`${name} was not shown for ${id}. If it is meant, write ${id}+: ${line}`)
    if (grade === '0') continue
    if (to < from) throw new Error(`The last sentence is before the first: ${line}`)
    const passage = byKey.get(item.key)!
    const spans = sentencesOf(passage.text)
    if (!spans[from - 1] || !spans[to - 1]) throw new Error(`No such sentence: ${line}`)
    const quote = passage.text.slice(spans[from - 1]![0], spans[to - 1]![1])
    found.push({
      key: item.key,
      id,
      evidence: { source: passage.source, quote, grade: Number(grade) as Grade },
    })
  }
  for (const { key, ids } of shown.values()) {
    for (const id of ids) {
      const entry = (judged[id] ??= { seen: [], evidence: [] })
      if (!entry.seen.includes(key)) entry.seen.push(key)
    }
  }
  let added = 0
  for (const { key, id, evidence } of found) {
    const entry = (judged[id] ??= { seen: [], evidence: [] })
    if (!entry.seen.includes(key)) entry.seen.push(key)
    // Passages overlap, so the same words can be found twice.
    if (
      round === 1 &&
      entry.evidence.some((e) => e.source === evidence.source && e.quote === evidence.quote)
    )
      continue
    entry.evidence.push(evidence)
    added++
  }
  writeJudgements(of, judged, round, args.labels)
  console.log(`${shown.size} passages taken, ${added} pieces of evidence`)
}

/** How often two readings of the same passage for the same question agree, and Cohen's kappa. */
function agreement() {
  const byKey = new Map(readCorpus(args.index).passages.map((p) => [textKey(p.text), p]))
  const first = readJudgements(split)
  const second = readJudgements(split, 2)
  const gradeOf = (evidence: Evidence[], passage: Passage) =>
    Math.max(0, ...evidence.filter((e) => holds(passage, e)).map((e) => e.grade))
  const table = [0, 1, 2].map(() => [0, 0, 0])
  for (const [id, { seen, evidence }] of Object.entries(second)) {
    for (const key of seen) {
      const passage = byKey.get(key)
      if (passage && first[id]?.seen.includes(key))
        table[gradeOf(first[id].evidence, passage)]![gradeOf(evidence, passage)]!++
    }
  }
  const total = table.flat().reduce((a, b) => a + b, 0)
  const kappa = (groups: number[][]) => {
    const cell = (a: number[], b: number[]) =>
      a.flatMap((i) => b.map((j) => table[i]![j]!)).reduce((x, y) => x + y, 0) / total
    const same = groups.reduce((sum, g) => sum + cell(g, g), 0)
    const chance = groups.reduce((sum, g) => sum + cell(g, [0, 1, 2]) * cell([0, 1, 2], g), 0)
    return { same: same.toFixed(3), kappa: ((same - chance) / (1 - chance)).toFixed(3) }
  }
  const all = Object.values(first).reduce((n, { seen }) => n + seen.length, 0)
  console.log(
    `${total} of ${all} judgements were made twice (${((100 * total) / all).toFixed(1)}%)`
  )
  ;(console.log('First reading down, second across, grades 0 1 2'), console.table(table))
  console.log(
    'Same grade',
    kappa([[0], [1], [2]]),
    'Any evidence or none',
    kappa([[0], [1, 2]]),
    'Answer or not',
    kappa([[0, 1], [2]])
  )
}

const task = { show, take, agreement }[positionals[0] ?? '']
if (!task) throw new Error('Say show, take or agreement')
task()
