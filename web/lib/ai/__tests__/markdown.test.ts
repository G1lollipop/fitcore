import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown, stripMarkdown } from '@/lib/ai/markdown'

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
    expect(blocks[2]).toMatchObject({ type: 'list', ordered: false, items: [[{ text: 'Eggs' }], [{ type: 'strong', text: 'Chicken' }]] })
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true })
  })

  it('strips markers for previews', () => {
    expect(stripMarkdown('You have eaten **55 grams**.\n\n- Eat **113 g** more')).toBe(
      'You have eaten 55 grams. Eat 113 g more'
    )
  })
})
