import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { WeekList, WeekStrip } from '@/components/history/week-strip'
import { buildWeek } from '@/lib/metrics/week'

const TODAY = '2026-12-21'
const workouts = {
  '2026-12-19': [
    { id: 'w', workout_name: 'Push', sets: 9, duration_minutes: 45, calories_burned: 200, logged_at: '' },
  ],
}

describe.each([
  ['WeekStrip', WeekStrip],
  ['WeekList', WeekList],
])('%s', (_name, Week) => {
  it('marks the days with a workout, also when nothing was eaten, and says it in words', async () => {
    const onSelect = vi.fn()
    render(<Week week={buildWeek(TODAY, {}, workouts)} goal={2000} selected={TODAY} onSelect={onSelect} />)
    const trained = screen.getByRole('button', { name: 'Saturday, December 19: 0 kcal, 1 workout' })
    expect(within(trained).getByTestId('trained')).toBeInTheDocument()
    expect(screen.getAllByTestId('trained')).toHaveLength(1)
    await userEvent.click(trained)
    expect(onSelect).toHaveBeenCalledWith('2026-12-19')
  })
})
