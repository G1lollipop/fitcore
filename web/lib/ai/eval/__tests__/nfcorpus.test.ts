import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { plainWords, readBeir, scoreList } from '../retrieval/nfcorpus'

// Made-up lines: the data itself stays outside the repository.
describe('the second test', () => {
  it('reads the files of BEIR', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beir-'))
    try {
      mkdirSync(join(dir, 'qrels'))
      writeFileSync(join(dir, 'corpus.jsonl'), '{"_id":"d1","title":"One","text":"two"}\n')
      writeFileSync(join(dir, 'queries.jsonl'), '{"_id":"q1","text":"which"}\n')
      writeFileSync(
        join(dir, 'qrels/test.tsv'),
        'query-id\tcorpus-id\tscore\nq1\td1\t2\nq1\td2\t0\n'
      )
      const { passages, queries, labels } = readBeir(dir)
      expect(passages).toEqual([{ id: 'd1', source: 'd1', text: 'One two' }])
      expect(queries.get('q1')).toBe('which')
      expect(labels('test')).toEqual(new Map([['q1', new Map([['d1', 2]])]]))
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it('scores as trec_eval does', () => {
    const labels = new Map([
      ['a', 2],
      ['b', 1],
      ['c', 1],
    ])
    expect(scoreList(['a', 'b', 'c'], labels)['ndcg@10']).toBe(1)
    const scores = scoreList(['x', 'b', 'a'], labels)
    // The grade is the gain: 1 in the second place, 2 in the third.
    const best = 2 + 1 / Math.log2(3) + 1 / 2
    expect(scores['ndcg@10']).toBeCloseTo((1 / Math.log2(3) + 2 / 2) / best)
    expect(scores['recall@10']).toBeCloseTo(2 / 3)
    const late = [...Array.from({ length: 10 }, (_, i) => `x${i}`), 'a']
    expect(scoreList(late, labels)).toMatchObject({
      'ndcg@10': 0,
      'recall@10': 0,
      'recall@100': 1 / 3,
    })
  })

  it('takes words without case and punctuation', () => {
    expect(plainWords('Creatine, a "safe" B-12?')).toBe('creatine safe 12')
  })
})
