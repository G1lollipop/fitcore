/**
 * The comparison of real coach answers with two amounts of research text: which questions, what each
 * answer is given, and the sheets that the judges read. The rule is in docs/rag-improvement.md.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { leadingMarkers, markedWorks, withoutMarkers } from '@/lib/ai/cited-sources'
import { splitSentences } from '@/lib/ai/coach-guard'
import { RESEARCH_MAX_CHARS } from '@/lib/ai/coach-limits'
import type { Passage, Question } from '../retrieval/data'
import { howMany, readUnder, type Settings } from '../retrieval/rank'
import { randomNumbers } from '../retrieval/score'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ANSWERS_FILE = join(HERE, 'answers.jsonl')
export const JUDGEMENTS_FILE = join(HERE, 'judgements.json')

export const ARMS = {
  /** Today's app. */
  A: { limit: RESEARCH_MAX_CHARS, k: 'adaptive' },
  B: { limit: 24_000, k: 12 },
} as const satisfies Record<string, Pick<Settings, 'limit' | 'k'>>
export type Arm = keyof typeof ARMS

export const QUESTIONS = 100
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

export const readRows = (file = ANSWERS_FILE): Row[] =>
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
export const drawn = (questions: Question[]) =>
  shuffled(
    questions.filter((q) => q.inScope && q.queries?.length),
    SEED
  )

/** The first `count` questions of the draw. One that an arm had to leave out is replaced by the next. */
export function chosen(questions: Question[], rows: Row[], count = QUESTIONS): Question[] {
  const out = new Set(rows.flatMap((r) => (!isAnswer(r) && r.newSearch ? [r.id] : [])))
  return drawn(questions)
    .filter((q) => !out.has(q.id))
    .slice(0, count)
}

/** Which arm answers a question first: they take turns over the draw. */
export const armsInTurn = (questions: Question[], id: string): [Arm, Arm] =>
  drawn(questions).findIndex((q) => q.id === id) % 2 ? ['B', 'A'] : ['A', 'B']

/** The answer to ask for next: the one with the fewest tries, in the order of the draw. */
export function nextOpen(
  questions: Question[],
  rows: Row[],
  count?: number
): { question: Question; arm: Arm } | undefined {
  const open = chosen(questions, rows, count).flatMap((question) =>
    armsInTurn(questions, question.id)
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
export const givenTo = (arm: Arm, query: string, passages: Passage[]): Passage[] =>
  readUnder(ARMS[arm].limit, passages.slice(0, howMany(query, ARMS[arm].k)))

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

/** Every answer that names a source, on its own. */
export const claimSheets = (answers: readonly Answer[], size: number) =>
  inParts(
    shuffled(
      [...answers]
        .filter((a) => citedSentences(a).length)
        .sort((a, b) => (a.id + a.arm < b.id + b.arm ? -1 : 1)),
      SEED + 4
    ).map((answer, i) => ({ key: `c${String(i + 1).padStart(3, '0')}`, answer })),
    size
  )

const inParts = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  )

export const JUDGES = ['opus', 'sonnet'] as const
export type Judge = (typeof JUDGES)[number]
/** The better side, or `=`. */
export type Side = 'L' | 'R' | '='
export const ASPECTS = ['overall', 'answers', 'correct', 'useful'] as const
export type Aspect = (typeof ASPECTS)[number]
/** `y`: the passages of its number say it. `o`: only another passage does. `n`: none does. */
export type Support = 'y' | 'o' | 'n'
export interface Judgements {
  pairs: Record<Judge, Record<string, Record<Aspect, Side>>>
  claims: Record<Judge, Record<string, Support[]>>
}

/** Lines such as `p001 overall=L answers== correct=R useful=L | reason`. Throws on anything missing. */
export function readPairAnswers(text: string, keys: readonly string[]) {
  const line = new RegExp(`^(p\\d{3}) ${ASPECTS.map((a) => `${a}=([LR=])`).join(' ')}(?: *\\|.*)?$`)
  return byKey(text, keys, line, (sides) =>
    Object.fromEntries(ASPECTS.map((a, i) => [a, sides[i]]))
  ) as Record<string, Record<Aspect, Side>>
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
