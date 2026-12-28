// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createIndex,
  EMBEDDING_DIM,
  loadResearchIndex,
  searchIndex,
  type IndexFile,
  type ResearchIndex,
} from '@/lib/ai/research/research-index'
import { bylineOf, mayShip, titleOf } from '@/scripts/credit-lines.mjs'
import fixture from '@/lib/ai/eval/fixtures/research-queries.json'

/** A vector that points along one axis. */
const axis = (at: number): number[] => Array.from({ length: EMBEDDING_DIM }, (_, i) => (i === at ? 1 : 0))

describe('ranking', () => {
  const texts = ['creatine helps strength', 'sleep helps recovery', 'creatine creatine loading', 'sleep helps recovery']
  const vectors = Int16Array.from([0, 1, 2, 1].flatMap((at) => axis(at).map((x) => x * 32767)))
  const file: IndexFile = {
    model: 'gemini-embedding-001',
    vectorsSha256: createHash('sha256').update(vectors).digest('hex'),
    sources: ['a.txt', 'b.txt'],
    averageIdf: 1,
    words: '\ncreatine\t0 2:2\nhelps\t0 1 2\nstrength\t0\nsleep\t1 2\nrecovery\t1 2\nloading\t2',
    passages: texts.map((text, i) => [`p${i}`, i % 2, 3, text]),
  }
  const index = createIndex(file, vectors)

  it('puts a passage both searches found first, and gives vector hits their similarity', () => {
    const hits = searchIndex(index, 'creatine loading', axis(2), 10)
    expect(hits[0]).toEqual({ id: 'p2', source: 'a.txt', text: texts[2], score: 1 })
  })

  it('counts a text stored twice as one passage', () => {
    const hits = searchIndex(index, 'sleep', axis(1), 10)
    expect(hits.map((h) => h.text)).toEqual([...new Set(hits.map((h) => h.text))])
  })

  it('returns no more than asked for, and refuses a vector of another model', () => {
    expect(searchIndex(index, 'sleep', axis(1), 1)).toHaveLength(1)
    expect(() => searchIndex(index, 'sleep', [1, 2], 1)).toThrow('2 values')
    expect(() => searchIndex(index, 'sleep', axis(-1), 1)).toThrow('not usable')
    expect(() => searchIndex(index, 'sleep', axis(1).with(5, NaN), 1)).toThrow('not usable')
  })

  it('refuses files that do not belong together', () => {
    expect(() => createIndex(file, new Int16Array(EMBEDDING_DIM))).toThrow('does not fit together')
    expect(() => createIndex(file, Int16Array.from(vectors).reverse())).toThrow('does not fit together')
    expect(() => createIndex({ ...file, model: 'another' }, vectors)).toThrow('another')
  })
})

describe('credits', () => {
  it('lets through public domain and Creative Commons, but no ND and nothing unknown', () => {
    for (const license of [
      'CC BY 4.0',
      'CC BY-SA 4.0',
      'CC BY-NC 4.0',
      'CC BY-NC-SA 4.0',
      'Public domain (US government)',
    ])
      expect(mayShip({ license }), license).toBe(true)
    const refused = [
      'CC BY-ND 4.0',
      'CC BY-NC-ND 4.0',
      'CC BY-NC-SA 4.0, CC BY-ND 4.0',
      'Public domain',
      'All rights reserved',
      '',
    ]
    for (const license of refused) expect(mayShip({ license }), license).toBe(false)
    expect(mayShip({})).toBe(false)
  })

  it('names the publisher in the title of a page, and one or two authors in full', () => {
    const page = {
      title: 'Body Weight',
      authors: ['National Library of Medicine, MedlinePlus'],
      license: 'Public domain (US government)',
    }
    expect(titleOf(page)).toBe('Body Weight (MedlinePlus)')
    expect(titleOf({ ...page, authors: ["Office on Women's Health"] })).toBe("Body Weight (Office on Women's Health)")
    const paper = { title: 'Sleep', authors: ['A', 'B'], license: 'CC BY 4.0' }
    expect(titleOf(paper)).toBe('Sleep')
    expect(bylineOf(paper)).toBe('A and B · CC BY 4.0')
    expect(bylineOf({ ...paper, authors: ['A', 'B', 'C'] })).toBe('A et al. · CC BY 4.0')
  })
})

describe('the shipped index', () => {
  let index: ResearchIndex
  beforeAll(async () => {
    index = await loadResearchIndex()
  })

  it('credits every source, and ships none whose licence forbids changes', () => {
    const credits = JSON.parse(readFileSync(join(process.cwd(), '../rag/data/credits.json'), 'utf8')) as Record<
      string,
      { authors: string[]; year?: number; url: string; license: string; license_url: string }
    >
    const [shipped] = readFileSync(join(process.cwd(), 'research-index', 'SOURCES.md'), 'utf8').split('## Left out')
    const lines = shipped!.split(/\r?\n/).filter((line) => line.startsWith('- '))
    expect(lines).toHaveLength(index.file.sources.length)
    index.file.sources.forEach((source, i) => {
      const { authors, year, url, license, license_url } = credits[source]!
      expect(mayShip({ license }), source).toBe(true)
      expect(lines[i]!.startsWith(`- ${authors.join(', ')}. [`)).toBe(true)
      expect(lines[i]).toContain(`](${url})${year ? ` (${year})` : ''}. [`)
      expect(lines[i]!.endsWith(`[${license}](${license_url}). \`${source}\``)).toBe(true)
    })
  })

  const golden = JSON.parse(readFileSync(join(process.cwd(), '../rag/eval/golden_dataset_en.json'), 'utf8')) as {
    id: string
    question: string
    in_scope: boolean
    relevant_sources?: { source: string }[]
    expected_keywords?: string[]
  }[]
  const stored = (vector: string) => [...new Int16Array(Uint8Array.from(Buffer.from(vector, 'base64')).buffer)]

  // The vectors were stored once, so this calls no model. Within 8 passages the Python service
  // scored 0.919 and 0.914 with the works it had, and this index 0.892 and 0.919. Of its passages,
  // without those that hold no findings, 0.874 are found here (docs/research-index.md).
  it('finds what the Python RAG service found', () => {
    const hits: number[] = []
    const coverage: number[] = []
    const overlap: number[] = []
    const withoutFindings = new Set(fixture.service_without_findings)
    for (const [id, { vector, service }] of Object.entries(fixture.queries)) {
      const item = golden.find((g) => g.id === id)!
      const found = searchIndex(index, item.question, stored(vector), 8)
      const expected = service.filter((passage) => !withoutFindings.has(passage))
      overlap.push(found.filter((h) => expected.includes(h.id)).length / expected.length)
      if (!item.in_scope) continue
      const wanted = (item.relevant_sources ?? []).map((s) => s.source)
      if (wanted.length) hits.push(found.some((h) => wanted.includes(h.source)) ? 1 : 0)
      const text = found
        .map((h) => h.text)
        .join(' ')
        .toLowerCase()
      const words = item.expected_keywords ?? []
      if (words.length) coverage.push(words.filter((w) => text.includes(w.toLowerCase())).length / words.length)
    }
    const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length
    expect(overlap).toHaveLength(40)
    expect(mean(hits)).toBeGreaterThanOrEqual(0.89)
    expect(mean(coverage)).toBeGreaterThanOrEqual(0.91)
    expect(mean(overlap)).toBeGreaterThanOrEqual(0.87)
  })

  it('finds the works of December 24, 2026 within 3 passages, for each question about them', () => {
    expect(Object.keys(fixture.added)).toHaveLength(11)
    for (const [id, vector] of Object.entries(fixture.added)) {
      const { question, relevant_sources = [] } = golden.find((g) => g.id === id)!
      const found = searchIndex(index, question, stored(vector), 3).map((h) => h.source)
      expect(relevant_sources.length, question).toBeGreaterThan(0)
      expect(found, question).toEqual(expect.arrayContaining(relevant_sources.map((s) => s.source)))
    }
  })

  it('ships no work that is off topic for this app', () => {
    const excluded = JSON.parse(readFileSync(join(process.cwd(), '../rag/data/index_exclude.json'), 'utf8'))
    expect(index.file.sources.filter((s) => s in excluded)).toEqual([])
  })

  it('ships no passage that was read and holds no findings, and still ships its work', () => {
    const list = JSON.parse(readFileSync(join(process.cwd(), '../rag/data/passages_exclude.json'), 'utf8')) as {
      source: string
      passages: Record<string, string>
    }[]
    const leftOut = new Set(list.flatMap(({ passages }) => Object.values(passages)))
    expect(leftOut.size).toBe(53)
    const shipped = index.file.passages.map(([, , , text]) => createHash('sha256').update(text).digest('hex'))
    expect(shipped.filter((hash) => leftOut.has(hash))).toEqual([])
    const works = new Set(index.file.passages.map(([, at]) => index.file.sources[at]))
    expect(list.filter(({ source }) => !works.has(source))).toEqual([])
  })
})
