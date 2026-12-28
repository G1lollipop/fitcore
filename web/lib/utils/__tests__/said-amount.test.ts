import { describe, expect, it } from 'vitest'
import { saysHowMuch } from '../said-amount'

describe('saysHowMuch', () => {
  it.each([
    'I only ate half',
    'i ate half of it.',
    'I only had a quarter of it',
    'I had a third',
    'I ate about 50%',
    "I've eaten most of it",
    'I left half',
    'I ate all of it',
    'only half',
    'half',
    'Just half of it.',
    'ate half',
    '我只吃了一半',
    '吃了一半',
    '只吃了三分之一',
    '我喝了半碗',
    '吃了半碗',
    '吃了50%',
    '我吃了５０％',
    '我大概吃了一半左右。',
    '还剩一半',
    '一半',
    '我全吃了',
  ])('"%s" is how much was eaten', (words) => {
    expect(saysHowMuch(words)).toBe(true)
  })

  // A wrong match takes the chosen amount away, and the calories double.
  it.each([
    // Somebody else, or another food.
    '是番茄汤，我们都吃了',
    '旁边还有薯条，吃了一些',
    '里面有汤，喝了一点',
    '我们全都吃了',
    '我们都吃完了',
    '还有薯条，我吃了一些',
    '有一点酱，只吃了一点',
    '米饭，只吃了一半',
    '还有薯条 我吃了一半',
    '薯条我全吃了',
    '我朋友吃了一半',
    'my friend ate half',
    'There was also bread, I ate half',
    'there were fries too, I had some',
    'there were fries too. I ate half',
    'with bread and I ate half',
    'I ate half and my wife ate the rest',
    // How the food is.
    'I had half as much rice',
    'it was half as big',
    '85%',
    'It was 85%',
    '85%黑巧克力',
    'low fat milk, 2%',
    'I had a burger with some cheese',
    'I had soup with some bread',
    'I had 2% milk',
    'I had a quarter pounder',
    'I had half pork half beef',
    'I had a half chicken',
    'I had 1/2 cup rice',
    'I had rice with a little oil',
    'I had a burger with everything',
    'I had an everything bagel',
    'I had some cheese',
    'I had half an avocado on it',
    'soup with half an egg',
    'it is half pork, half beef',
    'quarter pounder',
    'most of it is rice',
    '一半猪肉一半牛肉',
    '半只鸡',
    '半糖',
    '半份米饭',
    '两片面包',
    '我吃了半只鸡',
    '我吃了一半猪肉一半牛肉',
    '我喝了半碗汤',
    '我喝了半杯牛奶',
    '一半一半',
    '一半是米饭',
    '其中一半是肉',
    '只有一点辣',
    '我吃了一半的米饭',
    '我吃了一些奶酪',
    // Not eaten.
    '不是一半',
    '我没吃一半',
    '我想吃一半',
    '没吃完',
    // Another food altogether.
    'tomato soup with bread',
    'turkey rashers',
    'I had tomato soup',
    '番茄汤配面包',
    '不是培根，是火鸡肉',
    '',
  ])('"%s" leaves the chosen amount alone', (words) => {
    expect(saysHowMuch(words)).toBe(false)
  })

  it('leaves the amount alone when more was said, also where it would be right', () => {
    expect(saysHowMuch('是番茄汤，我只吃了一半')).toBe(false)
    expect(saysHowMuch('It is tomato soup, I only ate half')).toBe(false)
  })
})
