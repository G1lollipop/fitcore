import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { NutritionDayData } from '@/app/actions/history'
import { TrendCharts } from '@/components/history/trend-charts'
import { buildWeek } from '@/lib/metrics/week'
import { addDays } from '@/lib/utils/date'

const TODAY = '2026-12-21'
const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }

/** Calories per day, today last. */
function show(...calories: number[]) {
  const diet: Record<string, NutritionDayData> = {}
  calories.reverse().forEach((kcal, i) => {
    const date = addDays(TODAY, -i)
    diet[date] = {
      goals,
      dietLogs: kcal
        ? [{ id: date, food_name: 'x', calories: kcal, protein: 100, carbs: 10, fat: 5, logged_at: '' }]
        : [],
    }
  })
  const length = Math.max(7, calories.length)
  render(<TrendCharts week={buildWeek(TODAY, diet, {}, length)} goals={goals} />)
}

describe('TrendCharts', () => {
  it('leaves the unfinished day out of the average and keeps the streak', () => {
    show(1900, 1800, 2000, 0)
    expect(
      screen.getByText('Average 1,900 a day over 3 days, goal 2,000. Logged 3 days in a row.')
    ).toBeInTheDocument()
    expect(screen.getByText('Average 100 g a day over 3 days, goal 150 g')).toBeInTheDocument()
  })

  it('does not let a light breakfast pull the average down', () => {
    show(1900, 1800, 2000, 250)
    expect(screen.getByText(/^Average 1,900 a day.*Logged 4 days in a row/)).toBeInTheDocument()
  })

  it('says why there is no average on the first day', () => {
    show(600)
    expect(screen.getByText('No full day yet, goal 2,000')).toBeInTheDocument()
  })

  it('does not claim a streak ends where the chart does', () => {
    show(...Array<number>(6).fill(1900), 0)
    expect(screen.getByText(/Logged at least 6 days in a row\.$/)).toBeInTheDocument()
  })

  it('counts a streak past seven days, and labels only the highest of thirty bars', () => {
    show(...Array<number>(20).fill(0), ...Array<number>(8).fill(1900), 2300, 100)
    expect(screen.getByText(/^Average 1,944 a day over 9 days.*Logged 10 days in a row\.$/)).toBeInTheDocument()
    expect(screen.getAllByText('2,300')).toHaveLength(1)
    expect(screen.queryByText('1,900')).not.toBeInTheDocument()
  })

  it('says when nothing was logged at all', () => {
    show(0)
    expect(screen.getByText('Nothing logged, goal 2,000')).toBeInTheDocument()
  })

  it('draws only calories above the goal in red, never protein, carbs or fat', () => {
    const day = (calories: number, macro: number): Record<string, NutritionDayData> => ({
      [TODAY]: {
        goals,
        dietLogs: [
          { id: 'x', food_name: 'x', calories, protein: macro, carbs: macro, fat: macro, logged_at: '' },
        ],
      },
    })
    const draw = (diet: Record<string, NutritionDayData>) =>
      render(<TrendCharts week={buildWeek(TODAY, diet, {}, 7)} goals={goals} />)
    const macros = draw(day(1900, 250))
    expect(screen.getAllByText('250')).toHaveLength(3)
    expect(macros.container.innerHTML).not.toContain('destructive')
    macros.unmount()
    draw(day(2300, 50))
    expect(screen.getByText('2,300')).toHaveClass('text-destructive')
  })
})
