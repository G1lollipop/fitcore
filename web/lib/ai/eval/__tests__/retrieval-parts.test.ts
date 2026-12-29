// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Corpus, Passage } from '@/lib/ai/eval/retrieval/data'
import {
  atMost,
  bytesOf,
  halfway,
  ordered,
  searches,
  shareRead,
  stems,
  stemSearch,
  vectorSearch,
  withNeighbours,
  withoutRepeats,
  type Asked,
} from '@/lib/ai/eval/retrieval/parts'
import { createSearcher, joinByRank, joinLists } from '@/lib/ai/eval/retrieval/rank'
import {
  ALONE,
  BASE,
  folderOf,
  takenOut,
  together,
  type Parts,
} from '@/lib/ai/eval/retrieval/together'
import { stillToRead, type Piece } from '@/lib/ai/eval/retrieval/score'

const passage = (text: string, source = 'a.txt'): Passage => ({ id: text, source, text })
const texts = (list: { passage: Passage }[]) => list.map((h) => h.passage.text)

/** Made-up vectors that are the same in every run. */
function madeUp(count: number, dim: number): Corpus {
  let state = 7
  const next = () => ((state = (state * 48271) % 2147483647) / 2147483647) * 2 - 1
  return {
    passages: Array.from({ length: count }, (_, i) => passage(`piece ${i} about topic${i % 5}`)),
    vectors: Int16Array.from({ length: count * dim }, () => Math.round(next() * 30_000)),
    dim,
    model: 'made up',
  }
}
const corpus = madeUp(60, 64)
const near = (row: number) => corpus.vectors.slice(row * 64, row * 64 + 64)

describe('smaller vectors', () => {
  it('find what the full ones find for a clear question', () => {
    for (const form of ['full', 'int8', 'binary', 'rescored'] as const)
      expect(texts(vectorSearch(corpus, 64, form)(near(17), 3))[0]).toBe('piece 17 about topic2')
  })
  it('rank int8 almost like the original', () => {
    const exact = texts(createSearcher(corpus).byVector(near(3), 10))
    expect(texts(vectorSearch(corpus, 64, 'full')(near(3), 10))).toEqual(exact)
    const int8 = texts(vectorSearch(corpus, 64, 'int8')(near(3), 10))
    expect(int8.filter((t) => exact.includes(t)).length).toBeGreaterThanOrEqual(9)
  })
  it('compare only the first values of a shorter one', () => {
    const pieces = {
      passages: [passage('a'), passage('b')],
      vectors: Int16Array.from([...[100, 0, 0, 0], ...[60, 0, 90, 90]]),
      dim: 4,
      model: '',
    }
    expect(vectorSearch(pieces, 2, 'full')([1, 0, 1, 1], 2)[1]!.score).toBeCloseTo(1)
    expect(vectorSearch(pieces, 4, 'full')([1, 0, 1, 1], 2)[1]!.score).toBeLessThan(0.7)
    expect(() => vectorSearch(pieces, 8, 'full')).toThrow('4 values')
  })
  it('count equal signs, and the later of two equal pieces wins', () => {
    const pieces = {
      passages: [passage('three'), passage('all'), passage('all, later'), passage('none')],
      vectors: Int16Array.from([5, 5, 5, -5, 9, 1, 1, 1, 1, 1, 1, 9, -1, -1, -1, -1]),
      dim: 4,
      model: '',
    }
    const found = vectorSearch(pieces, 4, 'binary')([1, 2, 3, 4], 4)
    expect(texts(found)).toEqual(['all, later', 'all', 'three', 'none'])
    expect(found.map((h) => h.score)).toEqual([1, 1, 0.5, -1])
    // The numbers put right what signs cannot tell apart.
    expect(texts(vectorSearch(pieces, 4, 'rescored')([9, 1, 1, 1], 1))).toEqual(['all'])
  })
  it('take less room', () => {
    expect(bytesOf(1024, 'full').disk).toBe(2048)
    expect(bytesOf(1024, 'rescored')).toEqual({ memory: 128, disk: 1024 })
  })
})

describe('the two searches together', () => {
  const lists = [['a', 'b', 'c'].map(passageHit), ['c', 'd'].map(passageHit)] as const
  function passageHit(text: string) {
    return { passage: passage(text), score: null }
  }
  it('join any number of lists', () => {
    expect(texts(joinLists([...lists]))).toEqual(texts(joinByRank(lists[0], lists[1], 0.5)))
    expect(texts(joinLists([...lists]))[0]).toBe('c')
    expect(texts(joinLists([...lists], [0.9, 0.1]))).toEqual(['c', 'a', 'b', 'd'])
  })
  it('join by scores, scaled over the candidates of both', () => {
    const pieces = {
      passages: [
        passage('creatine dose dose'),
        passage('rest days'),
        passage('sleep and rest'),
        passage('creatine'),
      ],
      vectors: Int16Array.from([0, 100, 100, 0, 80, 60, 60, 80]),
      dim: 2,
      model: '',
    }
    const search = createSearcher(pieces)
    const by = (weight: number) =>
      texts(search.searchByScore('dose', [1, 0], { weight, candidates: 4 }))
    expect(by(1)).toEqual(['rest days', 'sleep and rest', 'creatine', 'creatine dose dose'])
    expect(by(0)[0]).toBe('creatine dose dose')
  })
  it('know a word in another form', () => {
    expect(stems('The Squats, and squatting!')).toBe('squat squat')
    const pieces = {
      passages: [passage('He was squatting.'), passage('A run'), passage('Some rest')],
      vectors: new Int16Array(),
      dim: 0,
      model: '',
    }
    expect(texts(stemSearch(pieces)('squats', 3))).toEqual(['He was squatting.'])
  })
})

describe('the question', () => {
  it('goes halfway to another vector, whatever their lengths', () => {
    expect(halfway([10, 0], [0, 2])).toEqual([1, 1])
  })
  it('is asked again only when nothing is close', () => {
    const find = searches(corpus)['E second search']!
    const wordings = [40, 41, 42].map((row) => ({ query: 'nothing', vector: near(row) }))
    const close: Asked = { query: 'nothing', vector: near(5), wordings }
    const far: Asked = {
      ...close,
      vector: Int16Array.from({ length: 64 }, (_, d) => (d === 1 ? 1 : 0)),
    }
    expect(texts(find(close, 1))).toEqual(['piece 5 about topic0'])
    expect(texts(find(far, 1))).toContain('piece 41 about topic1')
  })
  it('has a setting for every line of the protocol that needs no other pieces', () => {
    const names = Object.keys(searches(madeUp(8, 1024))).filter((n) => !n.includes('vectors alone'))
    expect(names.filter((n) => n.startsWith('C '))).toHaveLength(11)
    // "D vectors alone" is the ninth.
    expect(names.filter((n) => n.startsWith('D '))).toHaveLength(8)
    expect(names.filter((n) => n.startsWith('E '))).toHaveLength(3)
  })
})

describe('the parts together', () => {
  const wide = madeUp(200, 1024)
  const vector = wide.vectors.slice(5 * 1024, 6 * 1024)
  const asked: Asked = { query: 'topic2 topic3', vector, hyde: wide.vectors.slice(1024, 2048) }
  it('are the settings of C, D and E when only one is there', () => {
    const known = searches(wide)
    expect(texts(together(wide, BASE)(asked, 21))).toEqual(texts(known.base!(asked, 21)))
    const ones: Partial<Parts>[] = [
      { C: 'int8' },
      { C: 'rescored' },
      { D: 'stems' },
      { D: 'vectors alone' },
      { E: 'HyDE' },
    ]
    for (const one of ones) {
      const parts = { ...BASE, ...one }
      const [{ alone, parts: without }] = takenOut(parts) as [ReturnType<typeof takenOut>[number]]
      expect(known[alone], alone).toBeDefined()
      expect(texts(together(wide, parts)(asked, 21)), alone).toEqual(
        texts(known[alone]!(asked, 21))
      )
      expect(without).toEqual(BASE)
    }
  })
  it('go back to the base one at a time', () => {
    const parts: Parts = { A: 'overlap-0', B: 'title', C: 'int8', D: 'stems', E: 'HyDE' }
    const out = takenOut(parts)
    expect(out.map(({ part, parts }) => `${part} ${folderOf(parts)}`)).toEqual([
      'A title',
      'B overlap-0',
      'C overlap-0-title',
      'D overlap-0-title',
      'E overlap-0-title',
    ])
    expect(ALONE.A(parts.A)).toBe('A overlap-0')
  })
})

describe('what is read', () => {
  const work = ['one', 'two', 'three', 'four'].map((t) => passage(t))
  const other = passage('other', 'b.txt')
  it('goes on with the same search at twice the depth', () => {
    const find = (_: Asked, count: number) =>
      work.slice(0, count).map((p) => ({ passage: p, score: null }))
    expect(ordered(find, { query: '', vector: new Int16Array() }, 2)).toEqual(work)
  })
  it('takes the pieces beside a hit, not those of another work', () => {
    const gather = withNeighbours([...work, other])
    expect(gather([work[3]!, work[2]!]).map((p) => p.text)).toEqual(['four', 'three', 'two'])
    expect(gather([other])).toEqual([other])
  })
  it('takes so many of one work', () => {
    expect(atMost(2)([...work, other]).map((p) => p.text)).toEqual(['one', 'two', 'other'])
  })
  it('gives no place of a work to a piece that does not fit', () => {
    const long = (n: number, chars: number) => ({ ...passage('x'.repeat(chars)), id: `long ${n}` })
    const list = [long(1, 20_000), long(2, 5_000), long(3, 3_000), long(4, 900)]
    expect(atMost(3)(list).map((p) => p.id)).toEqual(['long 1', 'long 3', 'long 4'])
    expect(atMost(2)(list).map((p) => p.id)).toEqual(['long 1', 'long 3'])
  })
  it('leaves out what was said', () => {
    const said = 'four sets a week are enough for most beginners who lift'
    const again = passage(`${said} here`)
    const fresh = passage(`${said} but ten sets a week give more growth in trained men and women`)
    expect(withoutRepeats([passage(said), again, fresh])).toEqual([passage(said), fresh])
  })
})

describe('measures', () => {
  it('share the evidence that was read, each character once', () => {
    expect(
      shareRead(
        [
          [0, 10],
          [5, 12],
        ],
        [[8, 16]]
      )
    ).toBe(0.5)
  })
  it('ask for the passages of today around a piece that nobody read', () => {
    const at = (a: number, b: number, id: string): Piece => ({
      id,
      source: 'a.txt',
      text: id,
      at: [a, b],
    })
    const today = [at(0, 1000, 'first'), at(1000, 2000, 'second'), at(2000, 3000, 'third')]
    const piece = at(900, 2040, 'piece')
    const seen = (p: Passage) => p.id === 'first'
    expect(stillToRead(piece, () => false, today, seen).map((p) => p.id)).toEqual(['second'])
    expect(stillToRead(piece, () => true, today, seen)).toEqual([])
  })
})
