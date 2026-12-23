import { describe, expect, it } from 'vitest'
import { saysHowMuch } from '../said-amount'

describe('saysHowMuch', () => {
  it.each([
    'I only ate half', 'i ate half of it', 'We shared it, I had a third', 'I only had a quarter of it',
    'I ate about 50%', "I've eaten most of it", 'I left half', 'I ate all of it', 'only half', 'half',
    'Just half of it.', '1/2', 'ate half', 'I had half the plate', 'I just had two bites',
  ])('"%s" is about how much was eaten', (words) => {
    expect(saysHowMuch(words)).toBe(true)
  })

  it.each([
    'tomato soup with bread', 'turkey rashers', 'soup with half an egg', 'it is half pork, half beef',
    'I had half an avocado on it', 'all beef', 'I had tomato soup', 'quarter pounder', 'most of it is rice',
    'with some cheese', 'low fat, 2% milk', '',
  ])('"%s" is about the food', (words) => {
    expect(saysHowMuch(words)).toBe(false)
  })
})
