import { describe, expect, it } from 'vitest'
import { markSentence } from '../mark-sentence'

const marked = (sentence: string, names: string[]) =>
  markSentence(sentence, names)
    ?.filter((p) => p.marked)
    .map((p) => p.text)

describe('markSentence', () => {
  it('marks each entry and keeps the sentence intact', () => {
    const text = 'two eggs on toast and a 30 min easy run'
    const parts = markSentence(text, ['Eggs on toast', 'Easy run'])
    expect(parts?.map((p) => p.text).join('')).toBe(text)
    expect(parts?.filter((p) => p.marked).map((p) => p.text)).toEqual(['eggs on toast', 'easy run'])
  })

  it('ignores case, plurals and word order', () => {
    expect(marked('2 Eggs, then rice with chicken', ['egg', 'Chicken rice'])).toEqual([
      'Eggs',
      'rice with chicken',
    ])
  })

  it('gives up on the whole sentence when any name is not in it', () => {
    expect(markSentence('oatmeal and a shake', ['Oatmeal', 'Protein shake'])).toBeNull()
    expect(markSentence('跑步 30 分钟', ['Running'])).toBeNull()
  })

  it('does not use the same words for two entries', () => {
    expect(markSentence('one egg', ['egg', 'egg'])).toBeNull()
    expect(marked('egg then another egg', ['egg', 'egg'])).toEqual(['egg', 'egg'])
  })

  it('does not join words from far apart', () => {
    expect(markSentence('rice at noon and later in the evening chicken', ['Chicken rice'])).toBeNull()
  })
})
