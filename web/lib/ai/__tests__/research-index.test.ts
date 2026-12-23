// @vitest-environment node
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
} from '@/lib/ai/research-index'
import fixture from '@/lib/ai/eval/fixtures/research-queries.json'

/** A vector that points along one axis. */
const axis = (at: number) => Array.from({ length: EMBEDDING_DIM }, (_, i) => (i === at ? 1 : 0))

describe('ranking', () => {
  const texts = ['creatine helps strength', 'sleep helps recovery', 'creatine creatine loading', 'sleep helps recovery']
  const file: IndexFile = {
    sources: ['a.txt', 'b.txt'],
    averageIdf: 1,
    words: '\ncreatine\t0 2:2\nhelps\t0 1 2\nstrength\t0\nsleep\t1 2\nrecovery\t1 2\nloading\t2',
    passages: texts.map((text, i) => [`p${i}`, i % 2, 3, text]),
  }
  const index = createIndex(file, Int16Array.from([0, 1, 2, 1].flatMap((at) => axis(at).map((x) => x * 32767))))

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
  })

  it('refuses files that do not belong together', () => {
    expect(() => createIndex(file, new Int16Array(EMBEDDING_DIM))).toThrow('does not fit together')
  })
})

describe('the shipped index', () => {
  let index: ResearchIndex
  beforeAll(async () => {
    index = await loadResearchIndex()
  })

  it('credits every source, and ships none whose licence forbids commercial use or changes', () => {
    const [shipped] = readFileSync(join(process.cwd(), 'research-index', 'SOURCES.md'), 'utf8').split('## Left out')
    const lines = shipped!.split('\n').filter((line) => line.startsWith('- ['))
    expect(lines.map((line) => line.match(/`(.+)`\)$/)?.[1])).toEqual(index.file.sources)
    for (const line of lines) expect(line).toMatch(/\]\(https:\/\/\S+\), CC BY(-SA)?( 4\.0)? \(/)
  })

  // The vectors were stored once, so this calls no model. Within 8 passages the Python
  // service scored 0.919 and 0.914, and this index 0.946 and 0.914 (docs/research-index.md).
  it('finds what the Python RAG service found', () => {
    const golden = JSON.parse(readFileSync(join(process.cwd(), '../rag/eval/golden_dataset_en.json'), 'utf8')) as {
      id: string
      question: string
      in_scope: boolean
      relevant_sources?: { source: string }[]
      expected_keywords?: string[]
    }[]
    const hits: number[] = []
    const coverage: number[] = []
    const overlap: number[] = []
    for (const [id, { vector, service }] of Object.entries(fixture.queries)) {
      const item = golden.find((g) => g.id === id)!
      const bytes = Uint8Array.from(Buffer.from(vector, 'base64'))
      const found = searchIndex(index, item.question, [...new Int16Array(bytes.buffer)], 8)
      overlap.push(found.filter((h) => service.includes(h.id)).length / service.length)
      if (!item.in_scope) continue
      const wanted = (item.relevant_sources ?? []).map((s) => s.source)
      if (wanted.length) hits.push(found.some((h) => wanted.includes(h.source)) ? 1 : 0)
      const text = found.map((h) => h.text).join(' ').toLowerCase()
      const words = item.expected_keywords ?? []
      if (words.length) coverage.push(words.filter((w) => text.includes(w.toLowerCase())).length / words.length)
    }
    const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length
    expect(overlap).toHaveLength(40)
    expect(mean(hits)).toBeGreaterThanOrEqual(0.94)
    expect(mean(coverage)).toBeGreaterThanOrEqual(0.91)
    expect(mean(overlap)).toBeGreaterThanOrEqual(0.95)
  })
})
