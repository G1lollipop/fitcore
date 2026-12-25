import { describe, expect, it } from 'vitest'
import { figureRows, leadFigure } from '../answer-figures'
import { parseMarkdown } from '../markdown'

const lead = (text: string) => leadFigure(parseMarkdown(text))
const rows = (text: string) => {
  const list = parseMarkdown(text).find((block) => block.type === 'list')
  return list?.type === 'list' ? figureRows(list.items) : undefined
}

describe('leadFigure', () => {
  it.each([
    ['Aim for **1.6–2.2 g/kg** of protein a day.', '1.6–2.2 g/kg'],
    ['You have **1,400 kcal** left today.', '1,400 kcal'],
    ['Do **10 to 20 sets per week**, spread out.', '10 to 20 sets per week'],
    ['Take **3–5 g a day [1]**, with a meal.', '3–5 g a day'],
    ['**Yes.** Take **3–5 g.** daily.', '3–5 g'],
  ])('%s', (text, figure) => expect(lead(text)).toBe(figure))

  it.each([
    ['Aim for 1.6–2.2 g/kg.'],
    ['**Week 1** is easy.'],
    ['**2 great options** exist.'],
    ['**3 sets of squats, then three of lunges, then rest**'],
    ['## Protein\n\nEat **150 g**.'],
    [''],
  ])('finds nothing to lead with in %j', (text) => expect(lead(text)).toBeNull())
})

describe('figureRows', () => {
  it('splits "Label: number" items', () => {
    expect(rows('- **Protein:** 104 of 168 g\n- Calories: 1,280 kcal.')).toEqual([
      { label: 'Protein', value: '104 of 168 g' },
      { label: 'Calories', value: '1,280 kcal' },
    ])
  })

  it('leaves a list alone when any item is not a figure', () => {
    expect(rows('- Protein: 104 g\n- Eat more fish')).toBeNull()
    expect(rows('- Protein: 104 g, which is still a good way under your target\n- Fat: 20 g')).toBeNull()
    expect(rows('- Protein: 104 g')).toBeNull()
  })
})
