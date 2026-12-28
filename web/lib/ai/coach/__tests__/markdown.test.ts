import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown, stripMarkdown, passageExcerpt } from '@/lib/ai/coach/markdown'

describe('coach markdown', () => {
  it('reads bold, italic and code inline', () => {
    expect(parseInline('You ate **55 grams** of *protein*, see `get_user_stats`.')).toEqual([
      { type: 'text', text: 'You ate ' },
      { type: 'strong', text: '55 grams' },
      { type: 'text', text: ' of ' },
      { type: 'em', text: 'protein' },
      { type: 'text', text: ', see ' },
      { type: 'code', text: 'get_user_stats' },
      { type: 'text', text: '.' },
    ])
  })

  it('leaves an unfinished marker (mid-stream) as text', () => {
    expect(parseInline('You ate **55')).toEqual([{ type: 'text', text: 'You ate **55' }])
  })

  it('does not treat snake_case or multiplication as emphasis', () => {
    expect(parseInline('3 * 4 sets of get_user_stats')).toEqual([
      { type: 'text', text: '3 * 4 sets of get_user_stats' },
    ])
  })

  it('splits paragraphs, headings and lists', () => {
    const blocks = parseMarkdown('## Plan\nEat more.\nSleep well.\n\n- Eggs\n- **Chicken**\n1. One\n2. Two')
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list'])
    expect(blocks[1]).toMatchObject({ type: 'paragraph', lines: [[{ text: 'Eat more.' }], [{ text: 'Sleep well.' }]] })
    expect(blocks[2]).toMatchObject({
      type: 'list',
      ordered: false,
      items: [[{ text: 'Eggs' }], [{ type: 'strong', text: 'Chicken' }]],
    })
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true })
  })

  it.each([
    ['a blank line', '1. Squat\n\n2. Bench', 'list'],
    ['a list of points', '1. Squat\n   - 3 sets\n2. Bench', 'list'],
    ['a line of text', '1. Squat\nThen rest.\n2. Bench', 'paragraph'],
  ])('goes on counting after %s', (_, source, between) => {
    const blocks = parseMarkdown(source)
    expect(blocks[0]).not.toHaveProperty('start')
    expect(blocks.at(-1)).toEqual({ type: 'list', ordered: true, start: 2, items: [[{ type: 'text', text: 'Bench' }]] })
    if (blocks.length > 2) expect(blocks[1]!.type).toBe(between)
  })

  it('begins at 1 where the model does', () => {
    const blocks = parseMarkdown('1. Squat\n2. Bench\n\nOn Friday:\n\n1. Row\n2. Dip')
    expect(blocks.map((block) => block.type)).toEqual(['list', 'paragraph', 'list'])
    for (const list of [blocks[0], blocks[2]]) {
      expect(list).toMatchObject({ ordered: true, items: { length: 2 } })
      expect(list).not.toHaveProperty('start')
    }
  })

  it('strips markers for previews', () => {
    expect(stripMarkdown('You have eaten **55 grams**.\n\n- Eat **113 g** more')).toBe(
      'You have eaten 55 grams. Eat 113 g more'
    )
  })
})

describe('the excerpt of a passage', () => {
  const sentence = 'Protein after training helps the muscles to grow.'

  it.each([
    [
      'a table and its caption',
      `| Group | Time | T1 | T2 |\r\n|---|---|---|---|\r\n| pre | post | 2 h | 24 h |\r\nMean values of both of the groups.\r\n${sentence}`,
    ],
    ['the head of a table without walls', `Group Time T1 T2 pre post 2 h 24 h\n${sentence}`],
    [
      'the key of a table',
      `RT: resistance training; ET: endurance training; CT: concurrent training for all groups.\n${sentence}`,
    ],
    [
      'the head of the file and a heading',
      `Title: A study of protein in adults.\nSource URL: https://example.org\nLicense: CC BY\n\n## 3.2. Results\n${sentence}`,
    ],
    [
      'a note of the publisher',
      `All published articles of this journal are available on ScienceDirect.\nCompeting interests: The authors have declared that no competing interests exist.\n${sentence}`,
    ],
    ['the end of a sentence', `. and so on for all of the other groups. ${sentence}`],
  ])('skips %s', (_what, passage) => {
    expect(passageExcerpt(passage)).toBe(sentence)
  })

  it('does not take the full stop of "et al." for an end', () => {
    const text = 'The review by Smith et al. Found that protein helps the muscles.'
    expect(passageExcerpt(text)).toBe(text)
  })

  it('ends a long one at a word', () => {
    const excerpt = passageExcerpt(`${sentence} `.repeat(6))
    expect(excerpt.length).toBeLessThanOrEqual(180)
    expect(excerpt).toMatch(/ \w+…$/)
  })

  it('is empty when there is no sentence', () => {
    expect(
      passageExcerpt(
        '| Subgroup name | SMD (95% CI) | p | Z | I2 |\n|---|---|---|---|---|\n| Low | 0.24 | 0.008 | 2.63 | 0% |'
      )
    ).toBe('')
  })
})
