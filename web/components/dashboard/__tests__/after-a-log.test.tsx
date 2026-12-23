import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { DietLogItem } from '@/app/actions/types'
import { DayBar } from '../day-bar'
import { TodayOverview } from '../today-overview'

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

describe('the day bar', () => {
  const before = [{ id: 'a', calories: 400 }]
  const after = [...before, { id: 'b', calories: 600 }]
  const parts = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('[data-entry]')]
  const widths = (box: HTMLElement) => parts(box).map((part) => part.style.width)
  const words = () => screen.getByRole('img').getAttribute('aria-label')

  it('says the new total at once, adds a part for the entry and keeps the others', () => {
    const { container, rerender } = render(<DayBar entries={before} goal={2000} />)
    const first = parts(container)[0]
    expect(widths(container)).toEqual(['20%'])

    rerender(<DayBar entries={after} goal={2000} />)
    expect(words()).toMatch(/1,000/)
    expect(widths(container)).toEqual(['20%', '30%'])
    // The same element, or its width would jump instead of moving.
    expect(parts(container)[0]).toBe(first)
  })

  it('moves a corrected entry in place, and takes a removed one away', () => {
    const { container, rerender } = render(<DayBar entries={after} goal={2000} />)
    const second = parts(container)[1]
    rerender(<DayBar entries={[before[0]!, { id: 'b', calories: 300 }]} goal={2000} />)
    expect(parts(container)[1]).toBe(second)
    expect(widths(container)).toEqual(['20%', '15%'])

    rerender(<DayBar entries={before} goal={2000} />)
    expect(words()).toMatch(/400/)
    expect(widths(container)).toEqual(['20%'])
  })

  it('stands for what was eaten once over the goal, and marks where the goal was', () => {
    const { container, rerender } = render(<DayBar entries={after} goal={1000} />)
    expect(screen.queryByTestId('goal-line')).toBeNull()

    rerender(<DayBar entries={after} goal={800} />)
    expect(widths(container)).toEqual(['40%', '60%'])
    expect(screen.getByTestId('goal-line')).toHaveStyle({ left: '80%' })
    expect(words()).toMatch(/200 over/)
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
        <TodayOverview dietLogs={logs} goals={null} resultIds={new Set(result)} />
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
