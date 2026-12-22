import { describe, expect, it } from 'vitest'
import { conversationTitle } from '../conversation-title'

describe('conversationTitle', () => {
  it.each([
    ['Am I getting enough protein?', 'Am I getting enough protein?'],
    ['减脂期每天应该吃多少蛋白质？', '减脂期每天应该吃多少蛋白质？'],
    ['¿Cuánta proteína necesito?', '¿Cuánta proteína necesito?'],
    ['BMI?', 'BMI?'],
    ['腿', '腿'],
    ['Best split for\n\n3 days a week.', 'Best split for 3 days a week'],
    ['**Squat** vs `leg press`', 'Squat vs leg press'],
  ])('uses the first question as written: %j', (message, title) => {
    expect(conversationTitle([message, 'And creatine?'])).toBe(title)
  })

  it.each([
    [['hi', 'How do I deload?'], 'How do I deload?'],
    [['Hello coach!', 'ok', 'How do I deload?'], 'How do I deload?'],
    [['Hi coach', 'How do I deload?'], 'How do I deload?'],
    [['hey there', 'How do I deload?'], 'How do I deload?'],
    [['你好', '怎么练背？'], '怎么练背？'],
    [['👍', '???', '1', 'How do I deload?'], 'How do I deload?'],
    [['', '   ', 'How do I deload?'], 'How do I deload?'],
  ])('skips messages without a topic: %j', (messages, title) => {
    expect(conversationTitle(messages)).toBe(title)
  })

  it.each([
    ['Hi coach, how do I deload?', 'how do I deload?'],
    ['hey how do I deload?', 'how do I deload?'],
    ['你好，怎么练背？', '怎么练背？'],
    ['Good morning! Is fasted cardio useful?', 'Is fasted cardio useful?'],
  ])('drops an opening greeting: %j', (message, title) => {
    expect(conversationTitle([message])).toBe(title)
  })

  it.each([
    'Good mornings or deadlifts?',
    'High-rep or low-rep?',
    'hi-rep sets for arms',
    'Good morning exercise form',
    'Test my one-rep max safely',
    '你好像说过要多吃蛋白质',
    '早餐吃什么？',
  ])('keeps words that only look like a greeting: %j', (message) => {
    expect(conversationTitle([message])).toBe(message)
  })

  it('falls back to the greeting when that is all there is', () => {
    expect(conversationTitle(['hi'])).toBe('hi')
    expect(conversationTitle(['你好！', '谢谢'])).toBe('你好！')
  })

  it.each([
    [[]],
    [['', '  \n']],
    [['?!', '👍']],
    [['[image]']],
    [['![meal](https://example.com/a.jpg)']],
    [['data:image/png;base64,iVBORw0KGgo=']],
    [['https://example.com/photo.png']],
  ])('has no title for %j', (messages) => {
    expect(conversationTitle(messages)).toBeNull()
  })

  it('keeps the text around an image or link', () => {
    expect(conversationTitle(['![x](a.png) Is this meal ok?'])).toBe('Is this meal ok?')
    expect(conversationTitle(['Is [this study](https://e.com/a) right?'])).toBe(
      'Is this study right?'
    )
  })

  it('names a long message after its first full question', () => {
    const lead = 'I am 80 kg, I train four times a week and I have been dieting for two months now.'
    expect(conversationTitle([`${lead} Is 1.6 g/kg of protein enough for me? Thanks.`])).toBe(
      'Is 1.6 g/kg of protein enough for me?'
    )
    // Too vague on its own, so the background is kept.
    expect(conversationTitle([`${lead} Any ideas?`])).toMatch(/^I am 80 kg, I train .*…$/)
  })

  it('cuts long text at a word, by width, and never inside an emoji', () => {
    const latin = conversationTitle(['progressive overload '.repeat(20)])!
    expect(latin.length).toBeLessThanOrEqual(80)
    expect(latin).toMatch(/(progressive|overload)…$/)

    expect(Array.from(conversationTitle(['蛋白质摄入'.repeat(30)])!)).toHaveLength(40)

    const family = '👨‍👩‍👧'
    const emoji = conversationTitle([`x${'a'.repeat(70)}${family.repeat(10)}`])!
    expect(emoji.replaceAll(family, '')).toBe(`x${'a'.repeat(70)}…`)
  })

  it('handles a huge pasted message', () => {
    expect(conversationTitle(['a'.repeat(200_000)])!.length).toBeLessThanOrEqual(80)
  })

  it('removes text-direction overrides', () => {
    expect(conversationTitle(['\u202eHow do I deload?'])).toBe('How do I deload?')
  })
})
