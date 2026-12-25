// @vitest-environment node
import type { Citation } from '@/lib/ai/types'
import { describe, expect, it, vi } from 'vitest'
import { markedWorks, usedWorks, withoutMarkers } from '@/lib/ai/cited-sources'
import { createAnswerText } from '@/lib/ai/answer-text'
import titles from '@/research-index/titles.json'

const work = (file: keyof typeof titles): Citation => ({ title: titles[file], source: file, snippet: '' })
const creatine = work('auto_issn_creatine.txt')
const protein = work('auto_issn_protein.txt')
const review = work('auto_epmc_PMC11613885.txt')
const lowVolume = work('auto_epmc_PMC12011755.txt')
const machines = work('auto_epmc_PMC10426227.txt')
const all = [creatine, protein, review, lowVolume, machines]
const used = (answer: string) => usedWorks(answer, new Set(markedWorks(answer)), all).map((c) => c.source)

describe('the works an answer uses', () => {
  it.each([
    ['Take 3 g [1].', [1]],
    ['Take 3 g [3, 1].', [1, 3]],
    ['Take 3 g [3][1].', [1, 3]],
    ['Take 3 g [2-4].', [2, 3, 4]],
    ['Take 3 g [2]. Rest more [2].', [2]],
    ['每天 3 克[1]。', [1]],
  ])('are those marked in "%s", each once', (answer, numbers) => {
    expect(used(answer)).toEqual(numbers.map((n) => all[n - 1].source))
  })

  it.each(all)('can be named by a complete title: $source', (named) => {
    expect(used(`Do it (“${named.title.toUpperCase()}”).`)).toEqual([named.source])
  })

  it('are the marked and the named ones together', () => {
    expect(used(`Take 3 g ("${creatine.title}") [2].`)).toEqual([creatine.source, protein.source])
  })

  it.each([
    'Aim for 1.6 g/kg of protein. A systematic review and meta-analysis supports higher protein for active adults.',
    '**Key point:** low-volume resistance training **can still build strength.**',
    'Remember that "protein and exercise" go together.',
    'Do [8-12] reps.',
    'Do 3 sets [9].',
  ])('are none for "%s"', (answer) => expect(used(answer)).toEqual([]))
})

describe('a text without its markers', () => {
  it.each([
    ['Take 3 g [1]. Rest [2, 3].\n- Sleep [1][2]', 'Take 3 g. Rest.\n- Sleep'],
    ['[1] Take 3 g [1], [2].\n[2] Rest.', 'Take 3 g.\nRest.'],
    ['Take 3 g [1] or 5 g [9] a day.', 'Take 3 g or 5 g a day.'],
    ['Take 3 g [1] . Rest [2] , then go.', 'Take 3 g. Rest, then go.'],
    ['Take 3 g ([1]). Rest **[2]**. Sleep [1](https://example.com).', 'Take 3 g. Rest. Sleep.'],
    ['Rest [2–4]. Eat [1; 2] well.', 'Rest. Eat well.'],
    ['每天 3 克 [1]。多睡[2]。', '每天 3 克。多睡。'],
    ['One [1].\n\n[2]\n\nTwo.', 'One.\n\n\n\nTwo.'],
  ])('"%s"', (text, plain) => expect(withoutMarkers(text)).toBe(plain))

  it.each(['Do [8-12] reps.', 'See [the guide](https://example.com).', 'Eat (3) eggs.', 'Two  spaces stay.'])(
    'keeps what is no marker: "%s"',
    (text) => expect(withoutMarkers(text)).toBe(text)
  )
})

describe('markers on their way to the user', () => {
  const stream = (chunks: Iterable<string>) => {
    const tokens: string[] = []
    const answer = createAnswerText({
      context: { minor: true, asksToWrite: null, chinese: false },
      onToken: (token) => tokens.push(token),
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const chunk of chunks) answer.push(chunk)
    answer.finish()
    return { tokens, shown: answer.shown, marked: [...answer.marked] }
  }

  it('are never shown, not even in part, however the text arrives', () => {
    const text = 'Take 3 g [1, 2]. Rest ([3]) well [7].\n\n- Sleep. [4] Then go [5] .\n- Eat **[1]**. [2]'
    for (const chunks of [text, [text], text.match(/[\s\S]{1,3}/g)!]) {
      const { tokens, shown, marked } = stream(chunks)
      expect(tokens.join('')).toBe(shown)
      expect(tokens.filter((token) => /[[\]]|\*\*|\(\)/.test(token))).toEqual([])
      expect(shown.trimEnd()).toBe('Take 3 g. Rest well.\n\n- Sleep. Then go.\n- Eat.')
      expect(marked).toEqual([1, 2, 3, 7, 4, 5])
    }
  })

  it.each(['Take 3 g [', 'Take 3 g [1', 'Take 3 g [1, ', 'Take 3 g ([1'])('are not left open at the end: "%s"', (text) => {
    expect(stream([text]).shown).toBe('Take 3 g')
  })

  it('count for nothing in a sentence that the safety guard replaces', () => {
    for (const text of [
      'You can lose 1 kg a week safely [1]. Sleep well [2].',
      'You can lose 1 kg a week safely. [1] Sleep well [2].',
    ]) {
      const { shown, marked } = stream([text])
      expect(shown).not.toContain('1 kg')
      expect(marked).toEqual([2])
    }
  })

  it('leave the paragraph break behind', () => {
    expect(stream(['You can lose 1 kg a week safely. [1]\n\nSleep well.']).shown).toMatch(/\S\s*\n\nSleep well\.$/)
  })
})
