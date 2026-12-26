import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TrainingBlock, type ExerciseLine } from '../training-block'

const lines = (n: number, weight?: string): ExerciseLine[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${i}`,
    name: `Exercise ${i + 1}`,
    sets: '3 × 8',
    weight,
  }))

/** What `globals.css` leaves in sight at a height with room for `fits` rows. */
const inSight = (fits: number) =>
  screen
    .getAllByRole('listitem')
    .filter((row) => row.dataset.fits === undefined || row.dataset.fits.split(' ').includes(`${fits}`))
    .map((row) => row.textContent!.replace('3 × 8', ''))

it('shows every exercise where there is room, and says how many are left out where not', () => {
  render(<TrainingBlock title="Push" summary="" lines={lines(6)} />)
  expect(inSight(6)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Exercise ${n}`))
  expect(inSight(5)).toEqual(['Exercise 1', 'Exercise 2', 'Exercise 3', 'Exercise 4', '+2 more'])
  expect(inSight(3)).toEqual(['Exercise 1', 'Exercise 2', '+4 more'])
})

it('counts another line of words as a row', () => {
  render(<TrainingBlock title="Rest day" summary="" linesTitle="Next: Pull" lines={lines(5)} />)
  expect(inSight(5)).toEqual(['Next: Pull', 'Exercise 1', 'Exercise 2', 'Exercise 3', '+2 more'])
})

it.each([
  [5, ['Exercise 6', 'Exercise 7', '+10 more']],
  [11, ['Exercise 11', 'Exercise 12', '+10 more']],
])('keeps the exercise that is going on in sight: %s', (current, expected) => {
  render(<TrainingBlock title="Push" summary="" lines={lines(12)} current={current} />)
  expect(inSight(3)).toEqual(expected)
})

it('opens the whole workout from the last row', async () => {
  const onMore = vi.fn()
  render(<TrainingBlock title="Push" summary="" lines={lines(12)} onMore={onMore} />)
  await userEvent.click(screen.getAllByRole('button', { name: 'Show all 12 exercises' })[0]!)
  expect(onMore).toHaveBeenCalledOnce()
})
