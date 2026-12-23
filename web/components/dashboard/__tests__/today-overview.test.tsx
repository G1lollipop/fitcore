/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getNutritionByDate } from '@/app/actions/history'

vi.mock('@/lib/ai/openai-compatible-client', () => ({
  openai: { chat: { completions: { create: vi.fn() } } },
}))

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      order: vi.fn().mockReturnThis(),
    }),
  },
}))

vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn().mockResolvedValue({ dietLogs: [] }),
}))

vi.mock('@/lib/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/date')>()),
  getTodayDate: () => '2026-07-08',
}))

import { TodayOverview } from '@/components/dashboard/today-overview'

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

describe('TodayOverview', () => {
  const baseProps = {
    dietLogs: [
      {
        id: 'm1',
        food_name: 'Rice bowl',
        calories: 1200,
        protein: 95,
        carbs: 180,
        fat: 40,
        logged_at: '2026-07-08T17:30:00.000Z', // 12:30 pm in Chicago
      },
    ],
    goals: { calories: 2500, protein: 150, carbs: 300, fat: 80 },
  }

  it('renders without crashing with minimal props', () => {
    const { container } = renderWithQuery(<TodayOverview {...baseProps} />)
    expect(container).toBeTruthy()
  })

  it('lists entries and says in words which ones are unchecked estimates', () => {
    const { rerender } = renderWithQuery(<TodayOverview {...baseProps} />)
    const row = () => screen.getByRole('button', { name: /rice bowl/i })
    expect(row()).toHaveTextContent('12:30 pm')
    expect(row()).not.toHaveTextContent(/AI estimate/)

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <TodayOverview {...baseProps} markedIds={new Set(['m1'])} />
      </QueryClientProvider>
    )
    expect(row()).toHaveTextContent(/AI estimate, not checked yet/)
  })

  describe('the order of the day', () => {
    const at = (id: string, food_name: string, logged_at: string) => ({ ...baseProps.dietLogs[0]!, id, food_name, logged_at })
    const breakfast = at('b', 'Oats', '2026-07-08T13:00:00.000Z')
    const dinner = at('d', 'Salmon', '2026-07-09T00:00:00.000Z')
    const run = {
      id: 'w', workout_name: 'Easy run', sets: null, duration_minutes: 30, calories_burned: 280,
      logged_at: '2026-07-08T20:00:00.000Z',
    }
    const names = () => screen.getAllByRole('button', { name: /^Edit/ }).map((row) => /^Edit (.*?):/.exec(row.textContent!)![1])

    it('lists food and workouts from morning to evening, as Record does', () => {
      renderWithQuery(<TodayOverview {...baseProps} dietLogs={[dinner, breakfast]} workoutLogs={[run]} />)
      expect(names()).toEqual(['Oats', 'Easy run', 'Salmon'])
    })

    it('opens with the newest entry in sight', () => {
      // jsdom has no layout: say that the rows need more room than there is.
      const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(640)
      try {
        renderWithQuery(<TodayOverview {...baseProps} dietLogs={[breakfast, dinner]} />)
        expect(screen.getByRole('button', { name: /^Edit Salmon/ }).parentElement!.scrollTop).toBe(640)
      } finally {
        height.mockRestore()
      }
    })
  })

  it('says how many entries are above the ones in sight, and goes there', async () => {
    // Four rows of 50 in a list of 100, which jsdom cannot lay out by itself.
    const list = (el: HTMLElement) => !!el.querySelector(':scope > button')
    const layout = {
      scrollHeight: (el: HTMLElement) => (list(el) ? 200 : 0),
      clientHeight: (el: HTMLElement) => (list(el) ? 100 : 0),
      offsetTop: (el: HTMLElement) => (el.parentElement && list(el.parentElement) ? [...el.parentElement.children].indexOf(el) * 50 : 0),
    }
    const spies = Object.entries(layout).map(([name, value]) =>
      vi.spyOn(HTMLElement.prototype, name as 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return value(this) })
    )
    const scrollTo = vi.fn()
    HTMLElement.prototype.scrollTo = scrollTo
    try {
      const logs = [1, 2, 3, 4].map((n) => ({ ...baseProps.dietLogs[0]!, id: `${n}`, food_name: `Food ${n}`, logged_at: `2026-07-08T1${n}:00:00.000Z` }))
      renderWithQuery(<TodayOverview {...baseProps} dietLogs={logs} />)
      fireEvent.click(screen.getByRole('button', { name: '2 earlier' }))
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }
  })

  it("starts the day's meals from the page's rows instead of reading them again", () => {
    vi.mocked(getNutritionByDate).mockClear()
    renderWithQuery(<TodayOverview {...baseProps} userId="user-1" date="2026-07-08" />)
    expect(getNutritionByDate).not.toHaveBeenCalled()
  })

  it("reads today when the page's rows are yesterday's", () => {
    vi.mocked(getNutritionByDate).mockClear()
    renderWithQuery(<TodayOverview {...baseProps} userId="user-1" date="2026-07-07" />)
    expect(getNutritionByDate).toHaveBeenCalledWith('2026-07-08')
  })
})
