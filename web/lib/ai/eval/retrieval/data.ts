/** The files of the retrieval test: questions, query vectors, judgements and passages. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
export const SHIPPED_INDEX = join(HERE, '../../../../research-index')

export const SPLITS = ['dev', 'test'] as const
export type Split = (typeof SPLITS)[number]

export interface Question {
  id: string
  /** As a user would type it. */
  question: string
  topic: string
  style: 'short' | 'vague' | 'specific' | 'out'
  inScope: boolean
  /** What the coach searches with, in its own words. Empty: it answers without a search. Missing: not asked yet. */
  queries?: string[]
}

/** 2: answers the question by itself. 1: only helps, or answers for other people or a part of it. */
export type Grade = 1 | 2

export interface Evidence {
  source: string
  /** Word for word as in the work. */
  quote: string
  grade: Grade
}

export interface Judgement {
  /** Every passage that was read for this question (`textKey`), also those that hold nothing. */
  seen: string[]
  evidence: Evidence[]
}
export type Judgements = Record<string, Judgement>

export interface VectorFile {
  model: string
  dim: number
  /** By `textKey` of the text; 16-bit little-endian integers in base64, scaled to use the whole range. */
  vectors: Record<string, string>
}

export interface Passage {
  id: string
  source: string
  /** What the model reads, and what evidence is looked for in. */
  text: string
  /** What is searched, when that is something else: with a title or a context added, or a smaller part. */
  search?: string
}

export interface Corpus {
  passages: Passage[]
  model: string
  dim: number
  vectors: Int16Array
}

/**
 * The text of every passage that may have been read, by `textKey`: of the shipped index and of the
 * others given. A passage of a new cut is known by these words, so the index that a judgement was
 * made in has to be among them.
 */
export const textsByKey = (...corpora: Corpus[]): Map<string, Passage> =>
  new Map(corpora.flatMap(({ passages }) => passages.map((p) => [textKey(p.text), p] as const)))

/** The works of each nested size, from a `sizes.json` or a `manifest.csv`: see run.ts. */
export function readSizes(file: string, inCorpus: ReadonlySet<string>): Record<string, string[]> {
  const text = readFileSync(file, 'utf8')
  let sizes: Record<string, string[]>
  if (file.endsWith('.csv')) {
    const rows = [...text.matchAll(/^\d+,([^,\r\n]*),([\w.-]+),/gm)].map(([, size, id]) => ({
      size: size === 'all' ? Infinity : Number(size || NaN),
      source: `${id}.txt`,
    }))
    if (!rows.length || rows.some((r) => !(r.size > 0)))
      throw new Error(`${file}: a size has to be a number or "all"`)
    const steps = [...new Set(rows.map((r) => r.size))].sort((a, b) => a - b)
    sizes = Object.fromEntries(
      steps.map((step) => [
        step === Infinity ? 'all' : String(step),
        rows.filter((r) => r.size <= step).map((r) => r.source),
      ])
    )
  } else sizes = JSON.parse(text) as Record<string, string[]>
  if (!Object.keys(sizes).length) throw new Error(`${file} names no size`)
  let before: string[] = []
  for (const [name, sources] of Object.entries(sizes)) {
    const here = new Set(sources)
    if (!sources.some((s) => inCorpus.has(s)))
      throw new Error(`Size ${name}: none of its works is in the index`)
    if (before.some((s) => !here.has(s)))
      throw new Error(`Size ${name} does not hold the size before it`)
    before = sources
  }
  return sizes
}

const at = (name: string) => join(HERE, name)
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T
/** One item a line, so that a change shows only what it changed. */
const lines = (entries: string[], open: string, close: string) =>
  `${open}\n${entries.join(',\n')}\n${close}\n`

export const textKey = (text: string) =>
  createHash('sha256').update(text).digest('hex').slice(0, 12)

export function toBase64(values: readonly number[]): string {
  const scale = 32767 / Math.max(...values.map(Math.abs))
  return Buffer.from(Int16Array.from(values, (x) => Math.round(x * scale)).buffer).toString(
    'base64'
  )
}
export const fromBase64 = (text: string): Int16Array =>
  new Int16Array(Uint8Array.from(Buffer.from(text, 'base64')).buffer)

export const questionsFile = (split: Split) => at(`questions.${split}.json`)
export const readQuestions = (split: Split) =>
  readJson<{ questions: Question[] }>(questionsFile(split)).questions
export const writeQuestions = (split: Split, questions: Question[]) =>
  writeFileSync(
    questionsFile(split),
    lines(
      questions.map((q) => JSON.stringify(q)),
      '{"questions":[',
      ']}'
    )
  )

export const judgementsFile = (split: Split, round: 1 | 2 = 1) =>
  at(`judgements.${split}${round === 2 ? '.second' : ''}.json`)
export const readJudgements = (split: Split, round: 1 | 2 = 1): Judgements =>
  existsSync(judgementsFile(split, round)) ? readJson(judgementsFile(split, round)) : {}
export const writeJudgements = (
  split: Split,
  judgements: Judgements,
  round: 1 | 2 = 1,
  to = judgementsFile(split, round)
) =>
  writeFileSync(
    to,
    lines(
      Object.entries(judgements)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(
          ([id, { seen, evidence }]) =>
            `${JSON.stringify(id)}:{"seen":${JSON.stringify(seen)},"evidence":[${evidence.map((e) => `\n ${JSON.stringify(e)}`).join(',')}]}`
        ),
      '{',
      '}'
    )
  )

const QUERY_VECTORS = at('query-vectors.json')
export const readVectors = (file = QUERY_VECTORS): VectorFile =>
  existsSync(file) ? readJson(file) : { model: 'gemini-embedding-001', dim: 768, vectors: {} }
export const writeVectors = (file: VectorFile, to = QUERY_VECTORS) => {
  const { vectors, ...rest } = file
  const entries = Object.entries(vectors).sort(([a], [b]) => (a < b ? -1 : 1))
  writeFileSync(
    to,
    lines(
      entries.map(([key, vector]) => `${JSON.stringify(key)}:${JSON.stringify(vector)}`),
      `${JSON.stringify(rest).slice(0, -1)},"vectors":{`,
      '}}'
    )
  )
}

/**
 * An index: the shipped one (`passages.json.gz`), or a folder with
 *   passages.jsonl or passages.jsonl.gz   {"id","source","text"} a line, and "search" when that is not the text
 *   vectors.bin                           one row of 16-bit integers a passage, in the same order
 *   index.json                            {"model","dim"}
 */
export function readCorpus(dir = SHIPPED_INDEX): Corpus {
  const bytes = readFileSync(join(dir, 'vectors.bin'))
  // Copied, because a file's bytes need not start where 16-bit values may.
  const vectors = new Int16Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
  )
  const shipped = join(dir, 'passages.json.gz')
  let corpus: Corpus
  if (existsSync(shipped)) {
    const file = JSON.parse(gunzipSync(readFileSync(shipped)).toString('utf8')) as {
      model: string
      sources: string[]
      passages: [string, number, number, string][]
    }
    const passages = file.passages.map(([id, source, , text]) => ({
      id,
      source: file.sources[source]!,
      text,
    }))
    corpus = { passages, model: file.model, dim: vectors.length / passages.length, vectors }
  } else {
    const packed = join(dir, 'passages.jsonl.gz')
    const data = existsSync(packed)
      ? gunzipSync(readFileSync(packed))
      : readFileSync(join(dir, 'passages.jsonl'))
    const passages: Passage[] = []
    // Line by line: the whole text can be longer than a string may be.
    for (let from = 0; from < data.length;) {
      const end = data.indexOf(10, from) < 0 ? data.length : data.indexOf(10, from)
      const row = data.toString('utf8', from, end).trim()
      if (row) passages.push(JSON.parse(row) as Passage)
      from = end + 1
    }
    corpus = {
      passages,
      vectors,
      ...readJson<{ model: string; dim: number }>(join(dir, 'index.json')),
    }
  }
  if (corpus.vectors.length !== corpus.passages.length * corpus.dim)
    throw new Error(
      `${dir} does not fit together: ${corpus.passages.length} passages, ${corpus.vectors.length} values of ${corpus.dim}`
    )
  return corpus
}
