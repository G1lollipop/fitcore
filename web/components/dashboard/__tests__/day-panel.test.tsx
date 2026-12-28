/// <reference types="@testing-library/jest-dom" />
import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TodayStats, UserGoals } from '@/app/actions/types'
import { DayPanel } from '../day-panel'
import { TodayMeals } from '../today-meals'

vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(async () => null),
  getNutritionRange: vi.fn(async () => null),
  getWorkoutHistory: vi.fn(async () => null),
}))
vi.mock('@/app/actions/updateGoals', () => ({ updateNutritionTargets: vi.fn() }))
vi.mock('@/components/dashboard/nutrition-targets-dialog', () => ({
  NutritionTargetsDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog">targets</div> : null),
}))
vi.mock('@/components/dashboard/today-diet-details', () => ({
  TodayDietDetails: () => <p>the meals</p>,
}))

const food = {
  id: 'm1',
  food_name: 'Rice bowl',
  calories: 1200,
  protein: 95,
  carbs: 180,
  fat: 40,
  logged_at: '2026-07-08T17:30:00.000Z',
}
const day = {
  total_calories: 1200,
  total_protein: 95,
  total_carbs: 180,
  total_fat: 40,
  calories_burned: 0,
  diet_logs: [food],
  workout_logs: [],
} as unknown as TodayStats
const empty = {
  ...day,
  total_calories: 0,
  total_protein: 0,
  total_carbs: 0,
  total_fat: 0,
  diet_logs: [],
} as TodayStats
const goals: UserGoals = { target_calories: 2500, target_protein: 150, target_carbs: 300, target_fat: 80 }

const show = (today: TodayStats | null, target: UserGoals | null = goals) =>
  render(
    <DayPanel today={today} goals={target}>
      <input aria-label="log" />
    </DayPanel>
  )
const panel = () => screen.getByRole('region', { name: 'Your day' })

describe('the day panel', () => {
  it('states what is left, what was eaten and the goal', () => {
    show(day)
    expect(panel()).toHaveTextContent('1,300 kcal left')
    expect(screen.getByTestId('calories-eaten')).toHaveTextContent('1,200 eaten')
    expect(screen.getByRole('button', { name: /Goal 2,500/ })).toBeInTheDocument()
  })

  it('says how far over the goal the day is', () => {
    show(day, { ...goals, target_calories: 1000 })
    expect(panel()).toHaveTextContent('200 kcal over')
    expect(panel()).not.toHaveTextContent('kcal left')
  })

  it('names each macro with its amount and target', () => {
    show(day)
    for (const [label, value] of [
      ['Protein', '95 of 150 g'],
      ['Carbs', '180 of 300 g'],
      ['Fat', '40 of 80 g'],
    ])
      expect(screen.getByText(label!).parentElement).toHaveTextContent(value!)
  })

  it('shows the whole goal on an empty day', () => {
    show(empty)
    expect(panel()).toHaveTextContent('2,500 kcal for today')
    expect(screen.getByTestId('calories-eaten')).toHaveTextContent('0 eaten')
  })

  it('claims no goal when the targets could not be read', () => {
    show(day, null)
    expect(panel()).toHaveTextContent('1,200 kcal eaten')
    expect(panel()).not.toHaveTextContent(/left|over|of \d/)
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('claims nothing about a day that could not be read, and still takes a log', () => {
    show(null)
    expect(panel()).not.toHaveTextContent(/\d/)
    expect(within(panel()).getByRole('textbox', { name: 'log' })).toBeInTheDocument()
  })

  it.each([
    ['a day', day],
    ['an empty day', empty],
    ['an unread day', null],
  ])('opens the targets from %s', async (_, today) => {
    show(today)
    await userEvent.click(screen.getByRole('button', { name: /edit targets/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

it("opens the day's meals", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TodayMeals dietLogs={[food]} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: "Today's meals, 1 item" }))
  expect(within(screen.getByRole('dialog')).getByText('the meals')).toBeInTheDocument()
})
