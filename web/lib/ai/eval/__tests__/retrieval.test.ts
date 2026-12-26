// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fromBase64,
  judgementsFile,
  questionsFile,
  readCorpus,
  readJudgements,
  readQuestions,
  readVectors,
  SPLITS,
  textKey,
  type Passage,
} from '@/lib/ai/eval/retrieval/data'
import { createSearcher, howMany, readUnder, SHIPPED } from '@/lib/ai/eval/retrieval/rank'
import { bootstrap, holds, scoreRanking, scoreRead, wasJudged } from '@/lib/ai/eval/retrieval/score'
import { loadResearchIndex, searchIndex } from '@/lib/ai/research-index'

const passage = (text: string, source = 'a.txt'): Passage => ({ id: text, source, text })
const quote = 'Four sets a week are enough for most beginners, and ten sets give more growth.'

describe('evidence', () => {
  const evidence = { source: 'a.txt', quote }

  it('is found in any chunking, by its words', () => {
    expect(
      holds(passage(`Before. ${quote.toUpperCase().replaceAll(' ', '\n')} After.`), evidence)
    ).toBe(true)
    expect(holds(passage(quote, 'b.txt'), evidence)).toBe(false)
    // Most of it in one piece is enough, half of it is not.
    expect(holds(passage(quote.split(' ').slice(3).join(' ')), evidence)).toBe(true)
    expect(holds(passage(quote.split(' ').slice(8).join(' ')), evidence)).toBe(false)
  })

  it('knows a passage that was read under another cut', () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`)
    const old = passage(words.join(' '))
    const judge = wasJudged({ seen: ['old'], evidence: [] }, (p) => p.id, new Map([['old', old]]))
    expect(judge(passage(words.slice(10, 40).join(' ')))).toBe(true)
    expect(judge(passage([...words.slice(40), ...words.map((w) => `${w}x`)].join(' ')))).toBe(false)
  })
})

describe('scores', () => {
  const evidence = [
    { source: 'a.txt', quote: 'one two three', grade: 2 as const },
    { source: 'a.txt', quote: 'four five six', grade: 1 as const },
  ]
  const [answer, help, other] = [
    passage('x one two three'),
    passage('four five six y'),
    passage('nothing here at all'),
  ]

  it('asks for an answer, and counts the same evidence once', () => {
    const scores = scoreRanking([other!, help!, answer!, passage('one two three again')], evidence)
    expect(scores).toMatchObject({ 'hit@1': 0, 'hit@3': 1, 'recall@3': 1, mrr: 1 / 3 })
    expect(scores['ndcg@10']).toBeCloseTo((1 / Math.log2(3) + 3 / 2) / (3 + 1 / Math.log2(3)))
    expect(scoreRanking([answer!, help!], evidence)['ndcg@10']).toBe(1)
    expect(scoreRead([help!], evidence)).toEqual({ 'read hit': 0, 'read recall': 0.5 })
  })

  it('reads whole passages up to the limit, and a shorter one after one that does not fit', () => {
    const list = ['a'.repeat(6), 'b'.repeat(6), 'c'.repeat(3), 'a'.repeat(6)].map((t) => passage(t))
    expect(readUnder(10, list).map((p) => p.text[0])).toEqual(['a', 'c'])
    expect(readUnder(4, list)[0]!.text).toBe('aaaa')
  })

  it('gives the same interval in every run', () => {
    const deltas = Array.from({ length: 50 }, (_, i) => (i % 5 ? 0 : 1))
    expect(bootstrap(deltas)).toEqual(bootstrap(deltas))
    const { mean, low, high } = bootstrap(deltas)
    expect(mean).toBeCloseTo(0.2)
    expect(low).toBeGreaterThan(0.05)
    expect(high).toBeLessThan(0.35)
  })
})

describe('the files', () => {
  const { vectors, model, dim } = readVectors()
  const all = SPLITS.flatMap(readQuestions)

  it('hold every question once, with its searches and their vectors', () => {
    expect(all.filter((q) => q.inScope)).toHaveLength(150)
    expect(all.filter((q) => !q.inScope)).toHaveLength(30)
    expect(new Set(all.map((q) => q.id)).size).toBe(180)
    expect(new Set(all.map((q) => q.question.toLowerCase())).size).toBe(180)
    for (const q of all) {
      expect(q.queries, q.id).toBeDefined()
      for (const text of [q.question, ...q.queries!])
        expect(vectors[textKey(text)], text).toBeDefined()
    }
  })

  it('quote passages of the shipped index word for word', () => {
    const { passages } = readCorpus()
    const bySource = Map.groupBy(passages, (p) => p.source)
    for (const split of SPLITS) {
      const ids = new Set(readQuestions(split).map((q) => q.id))
      for (const [id, { evidence }] of Object.entries(readJudgements(split))) {
        expect(ids.has(id), id).toBe(true)
        for (const { source, quote } of evidence) {
          expect(
            bySource.get(source)?.some((p) => p.text.includes(quote)),
            `${id}: ${quote}`
          ).toBe(true)
        }
      }
    }
  })

  it('leave the test part as it was when it was frozen', () => {
    const doc = readFileSync(join(process.cwd(), '../docs/rag-improvement.md'), 'utf8')
    for (const file of [questionsFile('test'), judgementsFile('test')]) {
      if (!existsSync(file)) continue
      const hash = createHash('sha256')
        .update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'))
        .digest('hex')
      expect(doc, file).toContain(hash)
    }
  })

  it('rank as the app does with its settings', async () => {
    const corpus = readCorpus()
    expect([corpus.model, corpus.dim]).toEqual([model, dim])
    const searcher = createSearcher(corpus)
    const index = await loadResearchIndex()
    for (const q of readQuestions('dev')) {
      const text = q.queries![0] ?? q.question
      const vector = fromBase64(vectors[textKey(text)]!)
      const k = howMany(text, SHIPPED.k)
      const ours = searcher.search(text, vector, SHIPPED).slice(0, k)
      const app = searchIndex(index, text, [...vector], k)
      expect(
        ours.map((h) => [h.passage.id, h.score]),
        text
      ).toEqual(app.map((h) => [h.id, h.score]))
    }
  })

  it('takes other passages and other vectors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrieval-'))
    try {
      const passages = [
        { ...passage('creatine is safe'), search: 'Creatine review: creatine is safe' },
        passage('sleep well'),
        passage('drink water'),
      ]
      writeFileSync(join(dir, 'passages.jsonl'), passages.map((p) => JSON.stringify(p)).join('\n'))
      writeFileSync(join(dir, 'vectors.bin'), Int16Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]))
      writeFileSync(join(dir, 'index.json'), JSON.stringify({ model: 'other', dim: 3 }))
      const searcher = createSearcher(readCorpus(dir))
      expect(searcher.byVector([0, 5, 1], 1)[0]!.passage.text).toBe('sleep well')
      expect(searcher.byWords('review:', 5).map((h) => h.passage.text)).toEqual([
        'creatine is safe',
      ])
      // Every size of a collection is ranked as if it were an index of its own.
      expect(createSearcher(readCorpus(dir), [1]).byVector([5, 0, 1], 5)).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true })
    }
  })
})
