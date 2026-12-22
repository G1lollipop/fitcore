import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DietLogItem } from '@/app/actions/types'
import { buildDayLine } from '@/lib/metrics/day-line'
import { DayLine } from '../day-line'
import { TodayOverview } from '../today-overview'

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock('framer-motion', async (original) => ({
  ...(await original<typeof import('framer-motion')>()),
  useReducedMotion: () => motion.reduced,
}))
vi.mock('@/hooks/use-now-minutes', () => ({ useNowMinutes: () => 12 * 60 }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(async () => null),
  getNutritionRange: vi.fn(async () => null),
  getWorkoutHistory: vi.fn(async () => null),
}))
vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/logWorkout', () => ({ deleteWorkoutLog: vi.fn(), restoreWorkoutLog: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getWorkoutSets: vi.fn(), getProgress: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))

const proto = HTMLElement.prototype as { checkVisibility?: () => boolean }
const realCheck = proto.checkVisibility
let hidden = false
beforeEach(() => {
  motion.reduced = false
  hidden = false
  proto.checkVisibility = () => !hidden
})
afterEach(() => {
  if (realCheck) proto.checkVisibility = realCheck
  else delete proto.checkVisibility
})

describe('the day line', () => {
  const before = [{ id: 'a', minutes: 480, calories: 400 }]
  const after = [...before, { id: 'b', minutes: 720, calories: 600 }]
  const chart = (entries: typeof before, moves = true) => (
    <DayLine entries={entries} goal={2000} moves={moves} />
  )
  /** Height of the line at "now", from the top. */
  const level = (box: HTMLElement) =>
    Number(box.querySelector('path[stroke-width="3"]')!.getAttribute('d')!.match(/V([\d.]+)H[\d.]+$/)![1])
  const at = (entries: typeof before) => 100 - buildDayLine(entries, 2000, 720).nowY
  const eaten = () => screen.getByTestId('calories-eaten').textContent

  it('says the new total at once and moves the line up to it', async () => {
    const { container, rerender } = render(chart(before))
    expect(level(container)).toBeCloseTo(at(before))

    const seen = new Set<number>()
    rerender(chart(after))
    expect(eaten()).toBe('1,000 eaten')
    expect(level(container)).toBeCloseTo(at(before))

    await waitFor(
      () => {
        seen.add(level(container))
        expect(level(container)).toBeCloseTo(at(after))
      },
      { interval: 15 }
    )
    expect(seen.size).toBeGreaterThan(2)
  })

  it('jumps with reduced motion, and where it was not asked to move', () => {
    motion.reduced = true
    const reduced = render(chart(before))
    reduced.rerender(chart(after))
    expect(level(reduced.container)).toBeCloseTo(at(after))

    motion.reduced = false
    const plain = render(chart(before, false))
    plain.rerender(chart(after, false))
    expect(level(plain.container)).toBeCloseTo(at(after))
  })

  it('waits while it is hidden, and moves when it is back', async () => {
    const { container, rerender } = render(chart(before))
    hidden = true
    rerender(chart(after))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(level(container)).toBeCloseTo(at(before))

    hidden = false
    rerender(chart([...after]))
    await waitFor(() => expect(level(container)).toBeCloseTo(at(after)))
  })

  it('moves when a wider window brings it back without a render', async () => {
    const { container, rerender } = render(chart(before))
    hidden = true
    rerender(chart(after))
    hidden = false
    fireEvent(window, new Event('resize'))
    await waitFor(() => expect(level(container)).toBeCloseTo(at(after)))
  })

  it('goes back down when an entry is removed', async () => {
    const { container, rerender } = render(chart(after))
    rerender(chart(before))
    expect(eaten()).toBe('400 eaten')
    await waitFor(() => expect(level(container)).toBeCloseTo(at(before)))
    // Its dot goes with the last frame, a moment after the line looks level.
    await waitFor(() => expect(container.querySelectorAll('span.rounded-full')).toHaveLength(1))
  })
})

describe('a new entry in the list', () => {
  const food = (id: string, food_name: string): DietLogItem => ({
    id, food_name, calories: 300, protein: 10, carbs: 20, fat: 5, logged_at: new Date().toISOString(),
  })

  it('settles in once; the entries the page opened with do not', () => {
    const client = new QueryClient()
    const page = (logs: DietLogItem[], result: string[] = []) => (
      <QueryClientProvider client={client}>
        <TodayOverview dietLogs={logs} resultIds={new Set(result)} />
      </QueryClientProvider>
    )
    const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^Edit ${name}`) })
    const { rerender } = render(page([food('1', 'Eggs')]))
    expect(row('Eggs')).not.toHaveClass('animate-settle')

    rerender(page([food('1', 'Eggs'), food('2', 'Soup')]))
    expect(row('Soup')).toHaveClass('animate-settle')
    expect(row('Eggs')).not.toHaveClass('animate-settle')

    // Or it would run again when the user comes back from Record.
    // jsdom has no AnimationEvent, so React listens for the prefixed name here.
    fireEvent(row('Soup'), new Event('webkitAnimationEnd', { bubbles: true }))
    expect(row('Soup')).not.toHaveClass('animate-settle')

    // Rice settled in the Quick Log result; accepting it only moves it to the list.
    const logs = [food('1', 'Eggs'), food('2', 'Soup'), food('3', 'Rice')]
    rerender(page(logs, ['3']))
    rerender(page(logs))
    expect(row('Rice')).not.toHaveClass('animate-settle')
  })
})
