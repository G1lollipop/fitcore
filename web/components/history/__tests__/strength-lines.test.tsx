import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { UnitsProvider } from '@/components/units/units-context'
import { StrengthLines } from '@/components/history/strength-lines'

/** How high each point is drawn, in percent of the line's height; more is higher. */
function heights(...values: number[]) {
  const points = values.map((value, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, value }))
  const { container } = render(<StrengthLines lines={[{ key: 'a', name: 'A', unit: 'kg', points }]} />)
  return container
    .querySelector('polyline')!
    .getAttribute('points')!
    .split(' ')
    .map((point) => 100 - Number(point.split(',')[1]))
}

describe('StrengthLines', () => {
  it('goes up when the weight does, and down when it does', () => {
    const [low, middle, high] = heights(60, 70, 80)
    expect([low, middle, high]).toEqual([0, 50, 100])
    const [before, after] = heights(80, 60)
    expect(before).toBeGreaterThan(after!)
  })

  it('draws a small step small, around the middle', () => {
    const [before, after] = heights(100, 97.5)
    // 2.5 of a range of 20.
    expect(before! - after!).toBeCloseTo(12.5)
    expect((before! + after!) / 2).toBeCloseTo(50)
  })

  it('draws no change as a level line in the middle', () => {
    expect(heights(40, 40)).toEqual([50, 50])
  })
})

it('shows kilos in the gym unit, in the line and for screen readers', () => {
  const points = [
    { date: '2026-12-01', value: 60 },
    { date: '2026-12-08', value: 70 },
  ]
  render(
    <UnitsProvider choice={{ body: 'imperial', gym: null }}>
      <StrengthLines
        lines={[
          { key: 'a', name: 'Squat', unit: 'kg', points },
          { key: 'b', name: 'Dip', unit: 'reps', points },
        ]}
      />
    </UnitsProvider>
  )
  expect(screen.getByText('132.5 to 154.5 lb')).toBeInTheDocument()
  expect(screen.getByRole('list', { name: 'Squat' })).toHaveTextContent('132.5 lbDecember 8: 154.5 lb')
  expect(screen.getByText('60 to 70 reps')).toBeInTheDocument()
})
