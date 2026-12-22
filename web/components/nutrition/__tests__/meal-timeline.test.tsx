import { render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DietLogItem } from '@/app/actions/types'

const mocks = vi.hoisted(() => ({ deleteDietLog: vi.fn() }))

vi.mock('@/app/actions/logFood', () => ({ deleteDietLog: mocks.deleteDietLog }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: vi.fn() }))

import { useToast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { MealTimeline } from '../meal-timeline'

const diet = (id: string, food_name: string, logged_at: string): DietLogItem => ({
  id,
  food_name,
  calories: 250,
  protein: 15,
  carbs: 25,
  fat: 8,
  logged_at,
})

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  mocks.deleteDietLog.mockReset().mockResolvedValue({ success: true })
})

describe('MealTimeline (Today)', () => {
  it('groups meals by Today boundaries, renders midnight as 12 am, and keeps one-tap delete', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = vi.fn()
    render(
      <MealTimeline
        userId="user-1"
        onChange={onChange}
        logs={[
          // 2026-07-07 CDT: 00:00 -> 05:00Z (Late night), 10:15 -> 15:15Z (Breakfast)
          diet('d-midnight', 'Water and toast', '2026-07-07T05:00:00Z'),
          diet('d-late-breakfast', 'Eggs', '2026-07-07T15:15:00Z'),
        ]}
      />
    )

    const breakfastHeading = screen.getByRole('heading', { name: 'Breakfast' })
    const lateNightHeading = screen.getByRole('heading', { name: 'Late night' })
    expect(
      breakfastHeading.compareDocumentPosition(lateNightHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    expect(screen.getByText('10:15 am')).toBeInTheDocument()
    expect(screen.getByText('12 am')).toBeInTheDocument()

    // One-tap delete (unlike Record's two-tap confirmation).
    await user.click(screen.getByRole('button', { name: 'Delete Eggs' }))
    expect(mocks.deleteDietLog).toHaveBeenCalledTimes(1)
    expect(mocks.deleteDietLog).toHaveBeenCalledWith('d-late-breakfast')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('keeps the page when a delete gets no answer, and accepts that it was already gone', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.deleteDietLog
      .mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
      .mockResolvedValueOnce({ success: false, error: 'RECORD_NOT_FOUND' })
    const user = userEvent.setup({ delay: null })
    const onChange = vi.fn()
    render(<MealTimeline userId="user-1" onChange={onChange} logs={[diet('d-1', 'Eggs', '2026-07-07T15:15:00Z')]} />)
    const remove = () => screen.getByRole('button', { name: 'Delete Eggs' })

    await user.click(remove())
    await waitFor(() => expect(remove()).toBeEnabled())
    expect(renderHook(() => useToast()).result.current.toasts[0]?.description).toBe(en.errors.NO_ANSWER)
    expect(onChange).not.toHaveBeenCalled()

    await user.click(remove())
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    errorSpy.mockRestore()
  })
})
