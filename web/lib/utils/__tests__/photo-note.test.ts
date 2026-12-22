import { describe, expect, it } from 'vitest'
import { withoutNote } from '../photo-note'

describe('withoutNote', () => {
  it.each([
    ['half the rice', 'half the rice', ''],
    [' half the rice. ', 'half the rice', ''],
    ['half the rice, an apple', 'half the rice', 'an apple'],
    // Still typing: the last space matters.
    ['half the rice an ', 'half the rice', 'an '],
    ['an apple, half the rice', 'half the rice', 'an apple'],
    // Other words, though they look alike.
    ['eggs and toast', 'egg', null],
    ['1.5 cups of milk', '1', null],
    ['an apple', 'half the rice', null],
    ['an apple', '', null],
  ])('%j without %j is %j', (text, note, rest) => {
    expect(withoutNote(text, note)).toBe(rest)
  })
})
