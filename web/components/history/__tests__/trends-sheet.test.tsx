import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Progress } from '@/app/actions/training-history'
import { HistoryCenter } from '@/components/history/history-center'
import { UnitsProvider } from '@/components/units/units-context'
import type { UnitChoice } from '@/lib/units'
import { en } from '@/lib/i18n/dictionaries/en'
import { addDays, getTodayDate } from '@/lib/utils/date'

const { server, reads } = vi.hoisted(() => ({
  server: { down: new Set<string>(), progress: null as unknown },
  reads: [] as string[],
}))
const goals = { calories: 2000, protein: 150, carbs: 200, fat: 70 }
const today = getTodayDate()
const weekStart = addDays(today, -6)
const monthStart = addDays(today, -29)
const olderEnd = addDays(today, -7)

/** 1,500 kcal on each older day, 2,000 this week, 300 so far today; nothing two days ago. */
const day = (date: string) => {
  const calories = date === today ? 300 : date >= weekStart ? 2000 : 1500
  const none = date === addDays(today, -2)
  return {
    goals,
    dietLogs: none
      ? []
      : [{ id: date, food_name: 'Rice', calories, protein: 50, carbs: 50, fat: 10, logged_at: `${date}T18:00:00Z` }],
  }
}
const range = <T,>(start: string, end: string, value: (date: string) => T) => {
  const out: Record<string, T> = {}
  for (let date = start; date <= end; date = addDays(date, 1)) out[date] = value(date)
  return out
}

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(),
  getNutritionRange: async (start: string, end: string) => {
    reads.push(`food ${start} ${end}`)
    return server.down.has(`food ${end}`) ? {} : range(start, end, day)
  },
  getWorkoutHistory: async (start: string, end: string) => {
    reads.push(`workouts ${start} ${end}`)
    return server.down.has(`workouts ${end}`) ? {} : range(start, end, () => [])
  },
}))
vi.mock('@/app/actions/training-history', () => ({
  getExerciseHistory: vi.fn(),
  getWorkoutSets: vi.fn(),
  getProgress: async () => {
    reads.push('progress')
    return server.down.has('progress') ? null : server.progress
  },
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog: vi.fn() }))
vi.mock('@/app/actions/food-log', () => ({ deleteDietLog: vi.fn(), saveDietLog: vi.fn(), updateDietLog: vi.fn() }))
vi.mock('@/app/actions/workout-log', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))

const progress: Progress = {
  recap: {
    start: '2026-12-14',
    end: '2026-12-20',
    loggedDays: 5,
    workouts: 3,
    gain: { name: 'Squat', unit: 'kg', from: 70, to: 75 },
    hasEarlier: true,
  },
  strength: [
    {
      key: 'squat',
      name: 'Squat',
      unit: 'kg',
      points: [
        { date: '2026-12-08', value: 70 },
        { date: '2026-12-18', value: 75 },
      ],
    },
  ],
}

async function openTrends(units?: UnitChoice) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <UnitsProvider choice={units}>
        <HistoryCenter userId="user-1" />
      </UnitsProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup({ delay: null })
  // Record itself has read its week, unless this test holds that back.
  await act(async () => {})
  const before = [...reads]
  await user.click(screen.getAllByRole('button', { name: en.history.trends })[0]!)
  return { user, client, before, sheet: within(await screen.findByRole('dialog')) }
}
const month = () => screen.getByRole('button', { name: '30 days' })
const chart = (title: string) => screen.queryByRole('list', { name: title })
const bars = () => within(chart(en.history.caloriesTrend)!).getAllByRole('listitem')

beforeEach(() => {
  reads.length = 0
  server.down.clear()
  server.progress = progress
})
afterEach(() => onlineManager.setOnline(true))

describe('Trends', () => {
  it('names the gain in the gym unit', async () => {
    const { sheet } = await openTrends({ body: 'metric', gym: 'lb' })
    expect(await sheet.findByText(/Squat went from 154\.5 to 165\.5 lb\.$/)).toBeInTheDocument()
  })

  it('reads the sentence and the lines when opened, and 30 days only when they are chosen', async () => {
    const { user, before, sheet } = await openTrends()
    expect(before).toEqual([`food ${weekStart} ${today}`, `workouts ${weekStart} ${today}`])
    expect(
      await sheet.findByText('You logged 5 days and trained 3 times. Squat went from 70 to 75 kg.')
    ).toBeInTheDocument()
    expect(bars()).toHaveLength(7)
    expect(reads.slice(2)).toEqual(['progress'])

    await user.click(month())
    await waitFor(() => expect(bars()).toHaveLength(30))
    // Only the days the week did not hold, in one read each.
    expect(reads.slice(3)).toEqual([`food ${monthStart} ${olderEnd}`, `workouts ${monthStart} ${olderEnd}`])

    await user.click(screen.getByRole('button', { name: '7 days' }))
    await user.click(month())
    expect(bars()).toHaveLength(30)
    expect(reads).toHaveLength(5)
  })

  it('averages the full days of the range shown and says how many there are', async () => {
    const { user, sheet } = await openTrends()
    expect(sheet.getByText(/^Average 2,000 a day over 5 days, goal 2,000/)).toBeInTheDocument()
    expect(sheet.getByText(en.progress.averageRule)).toBeInTheDocument()
    await user.click(month())
    // (23 x 1,500 + 5 x 2,000) / 28
    expect(await sheet.findByText(/^Average 1,589 a day over 28 days, goal 2,000/)).toBeInTheDocument()
  })

  it('gives every bar and every point of a line in words', async () => {
    const { sheet } = await openTrends()
    const points = within(await sheet.findByRole('list', { name: 'Squat' })).getAllByRole('listitem')
    expect(points.map((point) => point.textContent)).toEqual(['December 8: 70 kg', 'December 18: 75 kg'])
    expect(sheet.getByText('70 to 75 kg')).toBeInTheDocument()
    expect(bars()[5]).toHaveTextContent(/: 2,000 kcal/)
    expect(bars()[4]).toHaveTextContent(/: nothing logged$/)
  })

  it('shows Try again, not a shorter or empty chart, when the older days cannot be read', async () => {
    server.down.add(`workouts ${olderEnd}`)
    const { user, sheet } = await openTrends()
    await user.click(month())
    expect(await sheet.findByText(en.progress.olderFailed)).toBeInTheDocument()
    expect(chart(en.history.caloriesTrend)).not.toBeInTheDocument()

    // The week is still there.
    await user.click(screen.getByRole('button', { name: '7 days' }))
    expect(bars()).toHaveLength(7)

    server.down.clear()
    await user.click(month())
    const retry = sheet.queryByRole('button', { name: en.common.tryAgain })
    if (retry) await user.click(retry)
    await waitFor(() => expect(bars()).toHaveLength(30))
  })

  it('shows Try again when the older days wait for a connection', async () => {
    const { user, sheet } = await openTrends()
    await sheet.findByRole('list', { name: 'Squat' })
    act(() => onlineManager.setOnline(false))
    await user.click(month())
    expect(await sheet.findByText(en.progress.olderFailed)).toBeInTheDocument()
    expect(sheet.getByRole('button', { name: en.common.tryAgain })).toBeEnabled()
    expect(chart(en.history.caloriesTrend)).not.toBeInTheDocument()

    act(() => onlineManager.setOnline(true))
    await waitFor(() => expect(bars()).toHaveLength(30))
  })

  it('opened offline from the start, shows no chart, day or sentence as empty', async () => {
    onlineManager.setOnline(false)
    const { sheet } = await openTrends()
    expect(sheet.getByText(en.common.loadFailed.week)).toBeInTheDocument()
    expect(sheet.getByText(en.progress.progressFailed)).toBeInTheDocument()
    expect(chart(en.history.caloriesTrend)).not.toBeInTheDocument()
    expect(screen.getByText(en.history.loadFailed)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/nothing/i)
  })

  it('offers the sentence and the lines again after a failed read, beside the charts', async () => {
    server.down.add('progress')
    const { user, sheet } = await openTrends()
    expect(await sheet.findByText(en.progress.progressFailed)).toBeInTheDocument()
    expect(bars()).toHaveLength(7)
    expect(sheet.queryByText(en.progress.strengthEmpty)).not.toBeInTheDocument()
    server.down.clear()
    await user.click(sheet.getByRole('button', { name: en.common.tryAgain }))
    expect(await sheet.findByRole('list', { name: 'Squat' })).toBeInTheDocument()
  })

  it('reads the sentence again each time it opens, and keeps the old one if that fails', async () => {
    const { user, sheet } = await openTrends()
    await sheet.findByRole('list', { name: 'Squat' })
    await user.keyboard('{Escape}')
    server.down.add('progress')
    await user.click(screen.getAllByRole('button', { name: en.history.trends })[0]!)
    const again = within(await screen.findByRole('dialog'))
    expect(await again.findByText(en.common.loadFailed.stale)).toBeInTheDocument()
    expect(again.getByText(/^You logged 5 days/)).toBeInTheDocument()
  })

  it.each([
    ['someone new', false, en.progress.recapFirst],
    ['someone who skipped the week', true, en.progress.recapSkipped],
  ])('tells %s in normal weight that there is no summary', async (_who, hasEarlier, text) => {
    server.progress = {
      recap: { ...progress.recap, loggedDays: 0, workouts: 0, gain: null, hasEarlier },
      strength: [],
    }
    const { sheet } = await openTrends()
    expect(await sheet.findByText(text)).not.toHaveClass('font-bold')
  })

  it('explains the strength lines before there are any', async () => {
    server.progress = { ...progress, strength: [] }
    const { sheet } = await openTrends()
    expect(await sheet.findByText(en.progress.strengthEmpty)).toBeInTheDocument()
  })

  it('shows six lines first and the rest on request', async () => {
    server.progress = {
      ...progress,
      strength: Array.from({ length: 9 }, (_, i) => ({ ...progress.strength[0]!, key: `e${i}`, name: `Lift ${i}` })),
    }
    const { user, sheet } = await openTrends()
    expect(await sheet.findAllByRole('heading', { level: 4 })).toHaveLength(6)
    await user.click(sheet.getByRole('button', { name: 'Show all 9 exercises' }))
    expect(sheet.getAllByRole('heading', { level: 4 })).toHaveLength(9)
  })
})
