// @vitest-environment node
import type { Citation } from '@/lib/ai/types'
import { describe, expect, it, vi } from 'vitest'
import { citedSources, keepMarkers, withoutMarkers } from '@/lib/ai/cited-sources'
import { createAnswerText } from '@/lib/ai/answer-text'
import titles from '@/research-index/titles.json'

const work = (file: keyof typeof titles): Citation => ({ title: titles[file], source: file, snippet: '' })
const creatine = work('auto_issn_creatine.txt')
const protein = work('auto_issn_protein.txt')
const review = work('auto_epmc_PMC11613885.txt')
const lowVolume = work('auto_epmc_PMC12011755.txt')
const machines = work('auto_epmc_PMC10426227.txt')
const all = [creatine, protein, review, lowVolume, machines]
const cited = (answer: string) => citedSources(answer, all).map((c) => [c.number, c.source])

describe('the sources an answer uses', () => {
  it.each([
    ['Take 3 g [1].', [1]],
    ['Take 3 g [1, 3].', [1, 3]],
    ['Take 3 g [3][1].', [1, 3]],
    ['Take 3 g [2]. Rest more [2].', [2]],
    ['每天 3 克[1]。', [1]],
  ])('are those with a number in "%s"', (answer, numbers) => {
    expect(cited(answer)).toEqual(numbers.map((n) => [n, all[n - 1].source]))
  })

  it('are only the numbered ones when another work is named too', () => {
    expect(cited(`Take 3 g ("${creatine.title}") [2].`)).toEqual([[2, protein.source]])
  })

  it.each([creatine, protein, review, lowVolume, machines])('can be named by a complete title: $source', (named) => {
    const answer = `Do it (“${named.title.toUpperCase()}”).`
    expect(cited(answer)).toEqual([[undefined, named.source]])
  })

  it.each([
    'Aim for 1.6 g/kg of protein. A systematic review and meta-analysis supports higher protein for active adults.',
    '**Tip:** protein and exercise **matter most.**',
    '**Note:** a systematic review and meta-analysis **showed mixed results.**',
    '**Key point:** low-volume resistance training **can still build strength.**',
    'Remember that "protein and exercise" go together.',
    'According to Effect of free-weight vs machine-based strength training on maximal strength, hypertrophy and jump performance, both work.',
    'See [1](https://example.com) for details.',
    'See ![1] for details.',
    'Rest [2-4] minutes between heavy sets.',
    'Do 3 sets [9].',
  ])('are none for "%s"', (answer) => expect(cited(answer)).toEqual([]))

  it('are none without a search', () => expect(citedSources('Rest [1].', [])).toEqual([]))
})

describe('the numbers in a text', () => {
  it.each([
    ['Take 3 g [4]. Rest [1].', 'Take 3 g. Rest [1].'],
    ['Take 3 g [1, 4].', 'Take 3 g [1].'],
    ['Take 3 g [1][4][0].', 'Take 3 g [1].'],
    ['Take 3 g [4][1].', 'Take 3 g [1].'],
    ['Take 3 g [1], [4].', 'Take 3 g [1].'],
    ['Take 3 g [1], [2]. Rest.', 'Take 3 g [1], [2]. Rest.'],
    ['Take 3 g [4] or 5 g [1].', 'Take 3 g or 5 g [1].'],
    ['See [4](https://example.com), rest [2-4] minutes.', 'See [4](https://example.com), rest [2-4] minutes.'],
  ])('stay only where there is a source: "%s"', (text, kept) => expect(keepMarkers(text, 3)).toBe(kept))

  it('all go when there is no list', () => {
    expect(withoutMarkers('Take 3 g [1]. Rest [2, 3].\n- Sleep [1][2]')).toBe('Take 3 g. Rest.\n- Sleep')
    expect(withoutMarkers('[1] Take 3 g [1], [2].\n[2] Rest.')).toBe('Take 3 g.\nRest.')
  })
})

describe('numbers on their way to the user', () => {
  const stream = (chunks: string[], sources = 2) => {
    const tokens: string[] = []
    const answer = createAnswerText({
      context: { minor: true, asksToWrite: null, chinese: false },
      sources: () => sources,
      onToken: (token) => tokens.push(token),
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    chunks.forEach(answer.push)
    answer.finish()
    return { tokens, shown: answer.shown }
  }

  it('are never shown in halves', () => {
    const { tokens, shown } = stream(['Take 3 g [', '1', ', 2', ']. Rest', ' well [', '7', '].'])
    expect(tokens).toEqual(['Take 3 g [1, 2]. ', 'Rest well.'])
    expect(citedSources(shown, all).map((c) => c.number)).toEqual([1, 2])
  })

  it('go away with a sentence that the safety guard replaces, and so does the source', () => {
    for (const text of [
      'You can lose 1 kg a week safely [1]. Sleep well [2].',
      'You can lose 1 kg a week safely. [1] Sleep well [2].',
    ]) {
      const { shown } = stream([text])
      expect(shown).not.toContain('1 kg')
      expect(shown).not.toContain('[1]')
      expect(citedSources(shown, all).map((c) => c.number)).toEqual([2])
    }
  })

  it('leave the paragraph break behind when they go', () => {
    const { shown } = stream(['You can lose 1 kg a week safely. [1]\n\nSleep well.'])
    expect(shown).toMatch(/\S\s*\n\nSleep well\.$/)
    expect(shown).not.toContain('[1]')
  })

  it('stay with their sentence when they stand behind its full stop', () => {
    expect(stream(['Take 3 g. [1] Rest. [9]']).shown).toBe('Take 3 g. [1] Rest. ')
  })
})
