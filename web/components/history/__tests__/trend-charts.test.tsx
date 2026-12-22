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
  render(<TrendCharts week={buildWeek(TODAY, diet, {})} goals={goals} />)
}

describe('TrendCharts', () => {
  it('leaves the unfinished day out of the average and keeps the streak', () => {
    show(1900, 1800, 2000, 0)
    expect(
      screen.getByText('Average 1,900 a day up to yesterday, goal 2,000. Logged 3 days in a row.')
    ).toBeInTheDocument()
    expect(screen.getByText('Average 100 g a day up to yesterday, goal 150 g')).toBeInTheDocument()
  })

  it('does not let a light breakfast pull the average down', () => {
    show(1900, 1800, 2000, 250)
    expect(screen.getByText(/^Average 1,900 a day.*Logged 4 days in a row/)).toBeInTheDocument()
  })

  it('says why there is no average on the first day', () => {
    show(600)
    expect(screen.getByText('No full day yet, goal 2,000')).toBeInTheDocument()
  })

  it('says when nothing was logged at all', () => {
    show(0)
    expect(screen.getByText('Nothing logged, goal 2,000')).toBeInTheDocument()
  })
})
