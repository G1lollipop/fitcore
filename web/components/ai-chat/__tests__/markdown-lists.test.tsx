import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { MarkdownText } from '../markdown-text'

it('shows the number that the coach gave an item, also after points of another list', () => {
  render(<MarkdownText text={'1. Warm up\n   - bike\n2. Lift\n3. Stretch'} />)
  const [first, points, second] = screen.getAllByRole('list') as HTMLOListElement[]
  expect(first!.start).toBe(1)
  expect(points!.tagName).toBe('UL')
  expect(points).not.toHaveAttribute('start')
  expect(second!.start).toBe(2)
  expect(second!.children).toHaveLength(2)
})
