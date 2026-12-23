import { describe, expect, it } from 'vitest'
import { saysHowMuch } from '../said-amount'

describe('saysHowMuch', () => {
  it.each([
    'I only ate half', 'i ate half of it', 'We shared it, I had a third', 'I only had a quarter of it',
    'I ate about 50%', "I've eaten most of it", 'I left half', 'I ate all of it', 'only half', 'half',
    'Just half of it.', '1/2', 'ate half', 'I had half the plate', 'I just had two bites',
    'I ate about half of the meal', 'I only ate half because I was full', 'I had some of it',
    'I ate the whole thing', 'I left half on the plate',
    '我只吃了一半', '吃了一半', '只吃了三分之一', '我喝了半碗', '吃了50%', '我大概吃了一半左右。',
    '太多了，我只吃了一半', '只吃了一点', '我把它吃了一半', '还剩一半', '一半', '我全吃了', '都吃完了', '只吃了两口',
    '我只吃了一點',
  ])('"%s" is about how much was eaten', (words) => {
    expect(saysHowMuch(words)).toBe(true)
  })

  it.each([
    'tomato soup with bread', 'turkey rashers', 'soup with half an egg', 'it is half pork, half beef',
    'I had half an avocado on it', 'all beef', 'I had tomato soup', 'quarter pounder', 'most of it is rice',
    'with some cheese', 'low fat, 2% milk', '',
    'I had a burger with some cheese', 'I had soup with some bread', 'I had 2% milk',
    'I had a quarter pounder', 'I had half pork half beef', 'I had a half chicken',
    'I had 1/2 cup rice', 'I had rice with a little oil', 'I had a burger with everything',
    'I had an everything bagel', 'I had some cheese', 'my friend ate half', 'low fat milk, 2%',
    '一半猪肉一半牛肉', '半只鸡', '两片面包', '我吃了半只鸡', '我吃了一半猪肉一半牛肉', '我喝了半碗汤',
    '我吃了一些奶酪', '番茄汤配面包', '没吃完', '我朋友吃了一半', '不是培根，是火鸡肉',
  ])('"%s" is about the food', (words) => {
    expect(saysHowMuch(words)).toBe(false)
  })
})
