// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AREAS } from '@/lib/ai/eval/retrieval/areas'
import {
  fromBase64,
  judgementsFile,
  questionsFile,
  readCorpus,
  readJudgements,
  readQuestions,
  readSizes,
  readVectors,
  SPLITS,
  textKey,
  textsByKey,
  type Passage,
} from '@/lib/ai/eval/retrieval/data'
import {
  createSearcher,
  howMany,
  joinByRank,
  plainWords,
  readUnder,
  SHIPPED,
} from '@/lib/ai/eval/retrieval/rank'
import {
  bootstrap,
  holds,
  joined,
  scoreRanking,
  scoreRead,
  wasJudged,
} from '@/lib/ai/eval/retrieval/score'
import { loadResearchIndex, searchIndex } from '@/lib/ai/research-index'

const passage = (text: string, source = 'a.txt'): Passage => ({ id: text, source, text })
const quote = 'Four sets a week are enough for most beginners, and ten sets give more growth.'

describe('settings to try', () => {
  it('compare words without case and punctuation', () => {
    expect(plainWords('Creatine (3-5 g/day), "Zone 2"; VO₂max.')).toBe(
      'creatine 3 5 g day zone 2 vo₂max'
    )
  })

  it('give each list its share, and a passage in both lists counts for both', () => {
    const hit = (text: string) => ({ passage: passage(text), score: null })
    const order = (weight: number) =>
      joinByRank([hit('a'), hit('b')], [hit('c'), hit('b')], weight).map((h) => h.passage.text)
    expect(order(0.5)).toEqual(['b', 'a', 'c'])
    expect(order(1).slice(0, 2)).toEqual(['a', 'b'])
  })
})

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

  it('is read when the two halves of it are, in pieces that touch', () => {
    const text = `Before it there is some more text. ${quote} After it too.`
    const piece = (from: number, to: number, source?: string) => ({
      ...passage(text.slice(from, to), source),
      at: [from, to] as [number, number],
    })
    const middle = text.indexOf('beginners')
    const halves = [piece(middle, text.length), piece(0, middle - 1)]
    expect(halves.some((p) => holds(p, evidence))).toBe(false)
    expect(joined(halves)).toMatchObject([{ text, at: [0, text.length] }])
    expect(holds(joined(halves)[0]!, evidence)).toBe(true)
    // Words in both of two pieces that overlap are there once.
    expect(joined([piece(0, middle + 9), piece(middle, text.length)])[0]!.text).toBe(text)
    // Not over a gap, and not over two works.
    expect(joined([piece(0, 30), piece(middle, text.length)])).toHaveLength(2)
    expect(joined([piece(0, middle - 1), piece(middle, text.length, 'b.txt')])).toHaveLength(2)
  })

  it('knows a passage that was read under another cut', () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`)
    const old = passage(words.join(' '))
    const judge = wasJudged({ seen: ['old'], evidence: [] }, (p) => p.id, new Map([['old', old]]))
    expect(judge(passage(words.slice(10, 40).join(' ')))).toBe(true)
    expect(judge(passage([...words.slice(40), ...words.map((w) => `${w}x`)].join(' ')))).toBe(false)
  })

  it('does not ask again for a passage that was read before the index was cut anew', () => {
    const shipped = readCorpus()
    const [id, { seen, evidence }] = Object.entries(readJudgements('dev')).find(
      ([, j]) => j.seen.length > j.evidence.length
    )!
    const old = textsByKey(shipped)
    const nothing = seen
      .map((key) => old.get(key)!)
      .find((p) => p.text.length > 1500 && !evidence.some((e) => holds(p, e)))!
    const cut = { ...nothing, id: 'new', text: nothing.text.slice(100, -100) }
    const unread = {
      ...cut,
      text: shipped.passages.find((p) => !seen.includes(textKey(p.text)))!.text,
    }
    const anew = { ...shipped, passages: [cut, unread] }
    const judge = wasJudged({ seen, evidence }, (p) => textKey(p.text), textsByKey(shipped, anew))
    expect([judge(cut), judge(unread)], id).toEqual([true, false])
    // The words of the new index alone do not know it.
    const without = wasJudged({ seen, evidence }, (p) => textKey(p.text), textsByKey(anew))
    expect(without(cut)).toBe(false)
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
    expect(scores).toMatchObject({
      'hit@1': 0,
      'hit@3': 1,
      'recall@1': 0,
      'recall@3': 1,
      mrr: 1 / 3,
    })
    // The help has one passage above it that was read in vain, the answer two.
    expect(scores['ndcg@10']).toBeCloseTo((1 / Math.log2(3) + 3 / 2) / 4)
    // Whole passages below the depth count for nothing.
    const deep = scoreRanking([...Array(5).fill(other!), answer!, help!], evidence)
    expect(deep['ndcg@5']).toBe(0)
    expect(deep['ndcg@10']).toBeGreaterThan(0)
    expect(scoreRead([help!], evidence)).toEqual({ 'read hit': 0, 'read recall': 0.5 })
  })

  it('never loses recall further down, and gives a perfect order 1 in any cut', () => {
    const quotes = ['one two three', 'four five six', 'seven eight nine', 'ten eleven twelve']
    const pieces = quotes.map((quote, i) => ({
      source: 'a.txt',
      quote,
      grade: (i < 2 ? 2 : 1) as 1 | 2,
    }))
    // Two pieces in one passage, or each in its own; best first.
    const cuts = [
      [`${quotes[0]} ${quotes[2]}`, `${quotes[1]} ${quotes[3]}`],
      [`${quotes[0]} ${quotes[1]}`, `${quotes[2]} ${quotes[3]}`],
      quotes,
    ].map((texts) => texts.map((t) => passage(t)))
    for (const cut of cuts) {
      const perfect = scoreRanking([...cut, other!], pieces)
      expect(perfect['ndcg@10']).toBe(1)
      expect(perfect['recall@10']).toBe(1)
      const late = scoreRanking([other!, ...cut], pieces)
      // One passage in vain costs the same in every cut.
      expect(late['ndcg@10']).toBeCloseTo(1 / Math.log2(3))
      for (const scores of [perfect, late]) {
        const recalls = [1, 3, 5, 8, 10].map((k) => scores[`recall@${k}`]!)
        expect(recalls).toEqual([...recalls].sort((a, b) => a - b))
      }
    }
    // Help before an answer costs, and so does an answer that comes late.
    expect(
      scoreRanking([passage(quotes[2]!), passage(quotes[0]!)], pieces)['ndcg@10']
    ).toBeLessThan(scoreRanking([passage(quotes[0]!), passage(quotes[2]!)], pieces)['ndcg@10']!)
    // What was read in vain between two pieces costs too: 3 + 1 / log2(3) of 4.
    expect(scoreRanking([answer!, other!, help!], evidence)['ndcg@10']).toBeCloseTo(
      (3 + 1 / Math.log2(3)) / 4
    )
    // More than ten pieces in the first ten places never make up for a place read in vain.
    const many = Array.from({ length: 12 }, (_, i) => `alpha${i} beta${i} gamma${i}`)
    const helps = many.map((quote) => ({ source: 'a.txt', quote, grade: 1 as const }))
    const [some, rest] = [passage(many.slice(0, 9).join(' ')), passage(many.slice(9).join(' '))]
    expect(scoreRanking([some, rest], helps)['ndcg@10']).toBe(1)
    expect(scoreRanking([some, other!, rest], helps)['ndcg@10']).toBeCloseTo(
      (9 + 1 / Math.log2(3)) / 10
    )
    const far = Array.from({ length: 14 }, (_, i) => passage(`nothing number ${i}`))
    expect(scoreRanking([...far, answer!], evidence).mrr).toBeCloseTo(1 / 15)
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
    expect(all.filter((q) => q.inScope)).toHaveLength(327)
    expect(all.filter((q) => !q.inScope)).toHaveLength(30)
    expect(new Set(all.map((q) => q.id)).size).toBe(357)
    expect(new Set(all.map((q) => q.question.toLowerCase())).size).toBe(357)
    for (const q of all) {
      expect(q.queries, q.id).toBeDefined()
      for (const text of [q.question, ...q.queries!])
        expect(vectors[textKey(text)], text).toBeDefined()
    }
  })

  it('put every question in scope in an area', () => {
    const topics = readQuestions('dev').flatMap((q) => (q.inScope ? [q.topic] : []))
    expect(topics.filter((topic) => !AREAS[topic])).toEqual([])
  })

  // Works of the larger collection were judged too. Their text is not in the repository, only the list.
  it('quote passages of the shipped index word for word, or name a work of the larger collection', () => {
    const { passages } = readCorpus()
    const bySource = Map.groupBy(passages, (p) => p.source)
    const collection = new Set(
      readFileSync(join(process.cwd(), '../rag/data/experiment/manifest.csv'), 'utf8')
        .split(/\r?\n/)
        .map((line) => `${line.split(',')[2]}.txt`)
    )
    for (const split of SPLITS) {
      const ids = new Set(readQuestions(split).map((q) => q.id))
      for (const [id, { evidence }] of Object.entries(readJudgements(split))) {
        expect(ids.has(id), id).toBe(true)
        for (const { source, quote } of evidence) {
          const shipped = bySource.get(source)
          expect(
            shipped ? shipped.some((p) => p.text.includes(quote)) : collection.has(source),
            `${id}: ${source}: ${quote}`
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

  // Two searches for each of 214 questions: more than the usual 5 seconds on a slow computer.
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
  }, 30_000)

  it('reads nested sizes, and refuses what is not one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrieval-'))
    try {
      const sizesOf = (name: string, text: string) => {
        writeFileSync(join(dir, name), text)
        return readSizes(join(dir, name), new Set(['a.txt', 'b.txt']))
      }
      const head = 'place,size,id,title\n'
      const both = { '1': ['a.txt'], all: ['a.txt', 'b.txt'] }
      expect(sizesOf('m.csv', `${head}1,1,a,A\n2,all,b,B\n`)).toEqual(both)
      expect(sizesOf('s.json', JSON.stringify(both))).toEqual(both)
      expect(() => sizesOf('m.csv', `${head}1,small,a,A\n2,all,b,B\n`)).toThrow('number')
      expect(() => sizesOf('s.json', '{"1":["a.txt"],"2":["b.txt"]}')).toThrow('before it')
      expect(() => sizesOf('s.json', '{"1":["c.txt"]}')).toThrow('none of its works')
      expect(() => sizesOf('s.json', '{}')).toThrow('names no size')
    } finally {
      rmSync(dir, { recursive: true })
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
