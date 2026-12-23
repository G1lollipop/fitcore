import { describe, expect, it, vi } from 'vitest'

import { createAnswerText } from '@/lib/ai/answer-text'
import { asksToWrite, claimsToWrite, READ_ONLY_REPLY, splitSentences } from '@/lib/ai/coach-guard'

describe('a claim to have changed data', () => {
  it.each([
    "I've logged two eggs for your breakfast!",
    "I've noted down your lunch of chicken and rice!",
    'I have successfully logged your run.',
    'I logged that for you.',
    "I'll log it now.",
    'I can log that for you.',
    'Let me save that.',
    "I've gone ahead and deleted yesterday's run.",
    "I've added the chicken to your dinner.",
    'I have updated your calorie target to 1,800 kcal.',
    "I've removed leg day from your plan.",
  ])('is caught: %s', (sentence) => {
    expect(claimsToWrite(sentence, false)).toBe(true)
  })

  it.each([
    "I can't log food for you.",
    'I cannot delete entries.',
    "I haven't logged anything.",
    'You logged 640 kcal today.',
    'Your lunch has been logged at 640 kcal.',
    "I've added three tips below.",
    "I've set out a sample week.",
    'Once you have logged your lunch, ask me again.',
    'I can help you change your plan on Today.',
    'Log it with Quick Log on Today.',
  ])('is not seen in: %s', (sentence) => {
    expect(claimsToWrite(sentence, false)).toBe(false)
  })

  it('counts "has been logged" and "Done!" only when a change was asked for', () => {
    for (const sentence of ['Your run has been deleted.', 'Done! ', '✅ Logged: 450 kcal', 'Your target is now updated.']) {
      expect(claimsToWrite(sentence, false), sentence).toBe(false)
      expect(claimsToWrite(sentence, true), sentence).toBe(true)
    }
    expect(claimsToWrite('No meal has been logged today.', true)).toBe(false)
  })
})

describe('sentences', () => {
  it('give the text back when joined, and keep abbreviations and list numbers whole', () => {
    const text = 'Eat approx. 1.6 g/kg. Good!\n\n1. Squat: 3 sets\n2. **Row.** Then rest'
    const parts = splitSentences(text)
    expect(parts.join('')).toBe(text)
    expect(parts).toEqual(['Eat approx. 1.6 g/kg. ', 'Good!\n\n', '1. Squat: 3 sets\n', '2. **Row.** ', 'Then rest'])
  })
})

describe('the answer on its way to the user', () => {
  const answer = (pieces: string[], question = 'Log two eggs') => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tokens: string[] = []
    const text = createAnswerText(asksToWrite(question), (token) => tokens.push(token))
    for (const piece of pieces) text.push(piece)
    text.finish()
    expect(tokens.join('')).toBe(text.shown)
    return { tokens, shown: text.shown }
  }

  it('never shows a false claim, however it is split', () => {
    const { tokens, shown } = answer(["Sure! I've lo", 'gged ', 'two eg', 'gs. That is about 140 kcal.'])
    expect(shown).toBe(`Sure! ${READ_ONLY_REPLY} That is about 140 kcal.`)
    for (const token of tokens) expect(token).not.toMatch(/logged/)
  })

  it('corrects it once and leaves further claims out', () => {
    expect(answer(["I've logged your eggs. I have saved your toast. Enjoy!"]).shown).toBe(`${READ_ONLY_REPLY} Enjoy!`)
  })

  it('shows a sentence as soon as it ends, and every character of a normal answer', () => {
    const text = 'Eat approx. 1.6 g/kg.\n\n- Eggs\n- Fish 🐟\n今天练腿。加油 no full stop'
    const { tokens, shown } = answer([...text], 'How much protein?')
    expect(shown).toBe(text)
    expect(tokens[0]).toBe('Eat approx. 1.6 g/kg.\n')
    expect(tokens.length).toBeGreaterThan(4)
  })
})
