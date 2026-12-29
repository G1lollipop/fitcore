/**
 * Comparisons of real coach answers, two for each question: which questions, what each answer is
 * given, and the sheets that the judges read. The rules are in docs/rag-improvement.md.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { leadingMarkers, markedWorks, withoutMarkers } from '@/lib/ai/coach/cited-sources'
import { splitSentences } from '@/lib/ai/safety/coach-guard'
import titles from '@/research-index/titles.json'
import type { Passage, Question } from '../retrieval/data'
import { howMany, readUnder, type Settings } from '../retrieval/rank'
import { randomNumbers } from '../retrieval/score'
import { checkQuotes } from './quotes'
import type { Wording } from './wordings'

const HERE = dirname(fileURLToPath(import.meta.url))

export type Arm = 'A' | 'B'
export interface ArmSettings extends Pick<Settings, 'limit' | 'k'> {
  /** Of the line about source numbers; without it, the app's own. */
  wording?: Wording
}
export interface Test {
  arms: Record<Arm, ArmSettings>
  /** Which questions of the draw: the first one, and how many. */
  from: number
  questions: number
  answers: string
  judgements: string
  /** Of all runs together. */
  mostRequests: number
  /** A trial of a wording: only B is asked, and A is what B answered in round 3. No pairs are judged. */
  trial?: boolean
  /** The test questions, each arm with its stored list of pieces (`lists.ts`) in place of a search. */
  stored?: {
    lists: string
    /** The draw is the order of sha256(`<salt> <id>`). */
    salt: string
    /** A question is replaced when an arm has failed so often. */
    mostTries: number
    /** Sonnet checks the source numbers of so many questions of the draw, Opus those of all. */
    claimsOfBoth: number
  }
}
type Draw = Pick<Test, 'from' | 'stored'>
const FIRST: Draw = { from: 0 }

const NOW = { limit: 24_000, k: 12 } as const
const trial = (n: number, wording: Wording): Test => ({
  arms: { A: { ...NOW, wording: 'old' }, B: { ...NOW, wording } },
  from: 0,
  questions: 40,
  answers: join(HERE, `trial-${n}-answers.jsonl`),
  judgements: join(HERE, `trial-${n}-judgements.txt`),
  mostRequests: 50,
  trial: true,
})
export const TESTS = {
  /** Round 3: the app until then against twice the text. */
  limit: {
    arms: { A: { limit: 12_000, k: 'adaptive' }, B: NOW },
    from: 0,
    questions: 100,
    answers: join(HERE, 'answers.jsonl'),
    judgements: join(HERE, 'judgements.json'),
    mostRequests: 260,
  },
  /** Round 4: when a sentence gets the number of a source. Not asked yet: no wording did better in its trial. */
  rules: {
    arms: { A: { ...NOW, wording: 'old' }, B: { ...NOW, wording: 'first' } },
    from: 100,
    questions: 89,
    answers: join(HERE, 'rules-answers.jsonl'),
    judgements: join(HERE, 'rules-judgements.json'),
    mostRequests: 200,
  },
  /** Their judgements are Opus's lines. */
  'trial-1': trial(1, 'first'),
  'trial-2': trial(2, 'second'),
  /** Round 5, asked of the app as it was then: a number counts only with words of the passage. No judge read the second. */
  'trial-3': { ...trial(3, 'quote'), judgements: join(HERE, 'trial-3-judgements.json') },
  'trial-4': { ...trial(4, 'quote-first'), judgements: join(HERE, 'trial-4-judgements.json') },
  /** G4 of docs/rag-experiments-2.md: what Qwen3-Embedding-0.6B finds (A) or the 4B (B). */
  models: {
    // The lists are cut at 24,000 characters. They hold about 21 pieces, so the app's 12 do not apply.
    arms: { A: { limit: 24_000, k: Infinity }, B: { limit: 24_000, k: Infinity } },
    from: 0,
    questions: 100,
    answers: join(HERE, 'models-answers.jsonl'),
    judgements: join(HERE, 'models-judgements.json'),
    mostRequests: 230,
    stored: { lists: join(HERE, 'models-lists.json'), salt: 'G4', mostTries: 3, claimsOfBoth: 40 },
  },
} satisfies Record<string, Test>

/** Why an answer that arrived whole cannot be used, by its form alone. */
export function broken(text: string, finishReason: string | null): string | undefined {
  if (!text.trim()) return 'empty'
  if (finishReason !== 'stop') return `cut off (${finishReason})`
  if (/^\s*(?:\{|\[\s*\{|```)|query_knowledge_base|<\/?tool/.test(text)) return 'wrong format'
}

/** What was asked for a test, and for a trial the old answers too. */
export const rowsOf = (test: Test): Row[] => [
  ...(test.trial
    ? readRows(TESTS.limit.answers).flatMap((r) =>
        r.arm === 'B' ? [{ ...r, arm: 'A' as Arm }] : []
      )
    : []),
  ...readRows(test.answers),
]

/** Of the draw, the sides and the order of the sheets. Fixed before the first answer. */
const SEED = 20261227

export interface Answer {
  id: string
  arm: Arm
  /** When it was asked, and whether it was the first or the second answer to its question. */
  at: string
  turn: 1 | 2
  /** As the user sees it. */
  text: string
  /** As the model wrote it, with the numbers of the works. */
  raw: string
  /** Passages given, by `textKey`, in order. */
  given: string[]
  /** Works given, and those the app would list below the answer. */
  works: number
  cited: string[]
  /** From the start of the answer step to the first text, to the first sentence shown, and to the end. */
  firstTextMs: number
  firstShownMs: number
  totalMs: number
  requests: number
  /** Of all requests of the answer step. `all` also holds what Google counts beside the two, such as thinking. */
  tokens: { in: number; out: number; all: number }
}
/** An attempt without an answer. `newSearch`: the model wanted a search that has no stored vector. */
export interface Failure {
  id: string
  arm: Arm
  at: string
  requests: number
  failed: string
  newSearch?: string
}
export type Row = Answer | Failure
export const isAnswer = (row: Row): row is Answer => 'text' in row

export const readRows = (file: string): Row[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line) as Row)
    : []

export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const next = randomNumbers(seed)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Every question in scope whose first step asks for a search, in random order. The first ones are asked. */
export function drawn(questions: Question[], { stored }: Draw = FIRST): Question[] {
  const all = questions.filter((q) => q.inScope && q.queries?.length)
  if (!stored) return shuffled(all, SEED)
  const place = ({ id }: Question) =>
    createHash('sha256').update(`${stored.salt} ${id}`).digest('hex')
  return all.sort((a, b) => (place(a) < place(b) ? -1 : 1))
}

/** `count` questions of the draw. One that an arm had to leave out is replaced by the next, if there is one. */
export function chosen(
  questions: Question[],
  rows: Row[],
  count: number,
  draw = FIRST
): Question[] {
  const failed = rows.filter((r): r is Failure => !isAnswer(r))
  const most = draw.stored?.mostTries ?? Infinity
  const out = new Set(
    failed
      .filter(
        (r) => r.newSearch || failed.filter((f) => f.id === r.id && f.arm === r.arm).length >= most
      )
      .map((r) => r.id)
  )
  return drawn(questions, draw)
    .slice(draw.from)
    .filter((q) => !out.has(q.id))
    .slice(0, count)
}

/** Which arm answers a question first: they take turns over the draw. */
export const armsInTurn = (questions: Question[], id: string, draw = FIRST): [Arm, Arm] =>
  drawn(questions, draw).findIndex((q) => q.id === id) % 2 ? ['B', 'A'] : ['A', 'B']

/** The answer to ask for next: the one with the fewest tries, in the order of the draw. */
export function nextOpen(
  questions: Question[],
  rows: Row[],
  count: number,
  draw = FIRST
): { question: Question; arm: Arm } | undefined {
  const open = chosen(questions, rows, count, draw).flatMap((question) =>
    armsInTurn(questions, question.id, draw)
      .map((arm) => ({
        question,
        arm,
        tries: rows.filter((r) => r.id === question.id && r.arm === arm),
      }))
      .filter(({ tries }) => !tries.some(isAnswer))
  )
  return open.sort((a, b) => a.tries.length - b.tries.length)[0]
}

/** What the model reads of a search's passages (the best first) in an arm. */
export const givenTo = ({ limit, k }: ArmSettings, query: string, passages: Passage[]): Passage[] =>
  readUnder(limit, passages.slice(0, howMany(query, k)))

/**
 * An answer with only the numbers that the app counted, in the short form of every arm, so that the
 * sheets do not tell the arms apart. `given`: its passages.
 */
export function asCounted(answer: Answer, { wording }: ArmSettings, given: Passage[]): Answer {
  if (!wording?.startsWith('quote')) return answer
  const works = [...new Set(given.map((p) => p.source))]
  // The first version took a title for words of the passage too.
  const title = (source: string) =>
    wording === 'quote' ? '' : ((titles as Record<string, string>)[source] ?? '')
  const passagesOf = (n: number) =>
    given
      .filter((p) => p.source === works[n - 1])
      .map((p) => ({ title: title(p.source), text: p.text }))
  const { text } = checkQuotes(answer.raw, passagesOf, true)
  return { ...answer, raw: text.replace(/[^\S\n]*\[0\]/g, '') }
}

const bare = (text: string) => withoutMarkers(text).replace(/\s+/g, ' ').trim()

/**
 * The sentences that name a source and that the user sees. "Take 3 g. [1] Rest." marks the first one.
 * A list of works at the end is no claim: the app leaves it out, sometimes not its heading.
 */
export function citedSentences({ raw, text }: Pick<Answer, 'raw' | 'text'>): string[] {
  const shown = bare(text)
  const parts: string[] = []
  for (const part of splitSentences(raw)) {
    const lead = leadingMarkers(part)
    if (lead && parts.length) parts.push(`${parts.pop()!.trimEnd()} ${lead.trim()}`)
    if (part.slice(lead.length).trim()) parts.push(part.slice(lead.length).trim())
  }
  return parts.filter((part) => {
    const claim = bare(part)
    return markedWorks(part).length > 0 && !claim.endsWith(':') && shown.includes(claim)
  })
}

// ── What the judges read ─────────────────────────────────────────────────────

export const REPEATED = 20
export interface Pair {
  /** On the sheet. */
  key: string
  id: string
  left: Arm
  /** Shown a second time, with the sides swapped. */
  repeat: boolean
}

/** All pairs in sheets of `size`: every question once, and `REPEATED` of them again in another sheet. */
export function pairSheets(ids: readonly string[], size: number): Pair[][] {
  const order = shuffled([...ids].sort(), SEED + 1)
  // Half of the questions show A on the left.
  const first = order.map((id, i) => ({ id, left: (i % 2 ? 'B' : 'A') as Arm, repeat: false }))
  const again = shuffled(first, SEED + 2)
    .slice(0, REPEATED)
    .map((p) => ({ ...p, left: (p.left === 'A' ? 'B' : 'A') as Arm, repeat: true }))
  for (let seed = SEED + 3; ; seed++) {
    const all = shuffled([...first, ...again], seed).map((p, i) => ({
      key: `p${String(i + 1).padStart(3, '0')}`,
      ...p,
    }))
    const sheets = inParts(all, size)
    if (sheets.every((sheet) => new Set(sheet.map((p) => p.id)).size === sheet.length))
      return sheets
  }
}

/** Every answer that names a source, on its own. `from`: how many stand on the sheets before these. */
export const claimSheets = (answers: readonly Answer[], size: number, from = 0) =>
  inParts(
    shuffled(
      [...answers]
        .filter((a) => citedSentences(a).length)
        .sort((a, b) => (a.id + a.arm < b.id + b.arm ? -1 : 1)),
      SEED + 4
    ).map((answer, i) => ({ key: `c${String(from + i + 1).padStart(3, '0')}`, answer })),
    size
  )

const inParts = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  )

export const JUDGES = ['opus', 'sonnet'] as const
/** Tonight's single stand-in judge. Saved under this name, never as opus or sonnet. */
export const GROK_JUDGE = 'grok-4.7' as const
export const ALL_JUDGES = [...JUDGES, GROK_JUDGE] as const
export type Judge = (typeof ALL_JUDGES)[number]
/** File suffix beside a sheet: `grok-4.7` is saved as `.grok.txt`. */
export const fileOf = (judge: Judge) => (judge === GROK_JUDGE ? 'grok' : judge)
/** `--judge grok-4.7` (or `grok`) takes that one judge; left out, opus and sonnet as before. */
export function judgesTaken(flag?: string): Judge[] {
  if (!flag) return [...JUDGES]
  if (flag === GROK_JUDGE || flag === 'grok') return [GROK_JUDGE]
  throw new Error(`--judge is ${GROK_JUDGE}, or left out for opus and sonnet`)
}
/** Judges whose pairs stand in a saved file, in a fixed order. */
export const judgesIn = (judged: Judgements): Judge[] => ALL_JUDGES.filter((j) => judged.pairs[j])
/** The better side, or `=`. */
export type Side = 'L' | 'R' | '='
export const ASPECTS = ['overall', 'answers', 'correct', 'useful'] as const
export type Aspect = (typeof ASPECTS)[number]
/** `y`: the passages of its number say it. `o`: only another passage does. `n`: none does. */
export type Support = 'y' | 'o' | 'n'
/**
 * Whether the passages answer the question (`-`), and when they do not, who tells the person so:
 * one side, both (`=`) or neither (`N`). Only asked with stored lists.
 */
export type Gap = '-' | Side | 'N'
export interface Judgements {
  pairs: Partial<Record<Judge, Record<string, Record<Aspect, Side> & { gap?: Gap }>>>
  claims: Partial<Record<Judge, Record<string, Support[]>>>
  /** What a judge wrote behind a line, by its key. Not kept in round 3. */
  reasons?: Partial<Record<Judge, Record<string, string>>>
}

export const readReasons = (text: string): Record<string, string> =>
  Object.fromEntries(
    [...text.matchAll(/^\s*([pc]\d{3}) [^|\n]*\|[^\S\n]*(.*\S)/gm)].map(([, key, why]) => [
      key,
      why,
    ])
  )

/** Lines such as `p001 overall=L answers== correct=R useful=L | reason`. Throws on anything missing. */
export function readPairAnswers(text: string, keys: readonly string[], withGap = false) {
  const said = [...ASPECTS.map((a) => `${a}=([LR=])`), ...(withGap ? ['gap=([-LR=N])'] : [])]
  const line = new RegExp(`^(p\\d{3}) ${said.join(' ')}(?: *\\|.*)?$`)
  return byKey(text, keys, line, (sides) =>
    Object.fromEntries([...ASPECTS, ...(withGap ? ['gap'] : [])].map((a, i) => [a, sides[i]]))
  ) as NonNullable<Judgements['pairs'][Judge]>
}

/** Lines such as `c001 y y n o | reason`, one letter for each sentence. */
export function readClaimAnswers(text: string, counts: Readonly<Record<string, number>>) {
  const found = byKey(text, Object.keys(counts), /^(c\d{3})((?: [yon])+)(?: *\|.*)?$/, ([all]) =>
    all!.trim().split(' ')
  ) as Record<string, Support[]>
  for (const [key, letters] of Object.entries(found))
    if (letters.length !== counts[key])
      throw new Error(`${key}: ${letters.length} letters for ${counts[key]} sentences`)
  return found
}

function byKey<T>(
  text: string,
  keys: readonly string[],
  line: RegExp,
  read: (groups: string[]) => T
): Record<string, T> {
  const out: Record<string, T> = {}
  for (const row of text.split(/\r?\n/).map((r) => r.trim())) {
    if (!row) continue
    const [, key, ...groups] = line.exec(row) ?? []
    if (!key) throw new Error(`Not in the format: ${row}`)
    if (!keys.includes(key) || out[key])
      throw new Error(`${key} is not on the sheet, or there twice`)
    out[key] = read(groups)
  }
  const missing = keys.filter((key) => !out[key])
  if (missing.length) throw new Error(`Missing: ${missing.join(', ')}`)
  return out
}

/** +1 when the side that is B's was better, -1 when A's was, 0 for no real difference. */
export const forB = (side: Side, left: Arm): number =>
  side === '=' ? 0 : (side === 'L') === (left === 'B') ? 1 : -1
