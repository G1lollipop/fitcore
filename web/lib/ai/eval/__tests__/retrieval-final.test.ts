// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { broughtUp, conclusion, touched } from '@/lib/ai/eval/retrieval/final-rules'
import { compare, readAnswers, split } from '@/lib/ai/eval/retrieval/reading'
import type { Scores } from '@/lib/ai/eval/retrieval/report'
import type { Piece } from '@/lib/ai/eval/retrieval/score'

const made = (recall: number, hit = 1): Scores =>
  Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [`q${i}`, { 'read recall': recall, 'read hit': hit }])
  )

describe('the evidence that decides', () => {
  const piece = (id: string, text: string, at: [number, number]): Piece => ({
    id,
    source: 'a.txt',
    text,
    at,
  })
  const one =
    'Creatine raised strength by eight percent in trained men over twelve weeks of lifting.'
  const two = 'Sleep of less than six hours lowered the strength of all lifters on the next day.'
  const today = new Map([['a.txt', [piece('p1', one, [0, 100]), piece('p2', two, [100, 200])]]])
  it('is what stands in the passages that the rows make a reader read', () => {
    const passages = touched([piece('x', one, [0, 90])], today)
    expect(passages.map((p) => p.id)).toEqual(['p1'])
    const evidence = [one, two].map((quote) => ({ source: 'a.txt', quote, grade: 1 as const }))
    expect(broughtUp(evidence, passages)).toEqual([evidence[0]])
  })
  it('holds a passage once, and not for a few letters over its border', () => {
    const over = [piece('x', one, [0, 130]), piece('y', two, [20, 180])]
    expect(touched(over.slice(0, 1), today).map((p) => p.id)).toEqual(['p1'])
    expect(touched(over, today).map((p) => p.id)).toEqual(['p1', 'p2'])
  })
})

describe('the words of G3', () => {
  const words = (base: Scores, one: Scores, target: Scores) =>
    conclusion({ base, 'G 1': one, target })
  it('say first whether the gain came again', () => {
    const [first, second] = words(made(0.5), made(0.6), made(0.6))
    expect(first).toMatch(/: gain\. The gain of HyDE is confirmed$/)
    expect(second).toMatch(/: reaches the target$/)
  })
  it('call everything but a gain not confirmed, also what is not worse', () => {
    const [first, second] = words(made(0.5), made(0.49), made(0.6))
    expect(first).toMatch(/: not worse\. The gain of HyDE is not confirmed$/)
    expect(second).toMatch(/: stays behind$/)
  })
  it('count fewer answers read against the target, whatever the read recall', () => {
    expect(words(made(0.5), made(0.7, 0.8), made(0.6))[1]).toMatch(/: stays behind$/)
  })
})

describe('the sheets', () => {
  const passage = (n: number, ids: string) =>
    `=== P${n} key${n} ${ids}\n1|First sentence of ${n}.\n2|Second.\n`
  const all = `SHEET dev\nr001 Does it help?\nr002 How much?\n\n${passage(1, 'r001 r002')}${passage(2, 'r002')}`

  it('put each question above its passage and draw a tenth again', () => {
    const { sheets, second } = split(all)
    expect(sheets).toHaveLength(1)
    expect(sheets[0]).toContain(
      '=== P0001 key1 r001 r002\n? r001 Does it help?\n? r002 How much?\n1|'
    )
    expect(second[0]).toMatch(/^SECOND SHEET dev\n/)
    expect(second[0]!.match(/^===/gm)).toHaveLength(1)
  })
  it('find what is missing, twice or out of place', () => {
    const [sheet] = split(all).sheets
    const read = readAnswers(
      sheet!,
      'P0001 r001 2 1-2\nP0001 r002 0\nP0002 r002 1 3\nP0002 r001 0\n'
    )
    expect([...read.grades]).toEqual([
      ['key1 r001', 2],
      ['key1 r002', 0],
    ])
    expect(read.wrong).toEqual(['P0002 r002 1 3', 'P0002 r001 0'])
    expect(read.missing).toEqual(['P0002 r002'])
    expect(readAnswers(sheet!, 'P0001 r001 0\nP0001 r001 1 1').wrong).toHaveLength(1)
    expect(readAnswers(sheet!, 'P0001 r001 1 2\nP0001 r001 1 1').wrong).toHaveLength(0)
  })
  it('are read again from three missed pieces on', () => {
    const grades = (...of: number[]) => new Map(of.map((g, i) => [`k${i}`, g]))
    const other = new Map([...grades(0, 0, 1)].map(([k, g]) => [`x${k}`, g]))
    const second = new Map([...grades(1, 2, 1, 0), ['xk0', 1], ['xk2', 0]])
    const got = compare([grades(0, 0, 0, 0), other], second)
    expect(got).toMatchObject({ pairs: 6, higher: 4, lower: 1, missed: [3, 1], again: [0] })
  })
})

describe('the test part', () => {
  it('stays closed without both of its flags, or with a folder of the other part', () => {
    const folder = mkdtempSync(join(tmpdir(), 'final-'))
    try {
      writeFileSync(join(folder, 'made.json'), '{"part":"dev","questions":196,"alike":true}')
      const run = (...flags: string[]) => {
        const options = ['--data', folder, '--base', folder, '--asked', folder, ...flags]
        const file = 'lib/ai/eval/retrieval/final.ts'
        return spawnSync(process.execPath, ['--import', 'tsx', file, 'pool', ...options], {
          encoding: 'utf8',
        }).stderr
      }
      for (const flags of [['--part', 'test'], ['--open-test']])
        expect(run(...flags)).toContain('need --part test and --open-test')
      expect(run('--part', 'test', '--open-test')).toContain('was made for the dev part')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 60_000)
})
