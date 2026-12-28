import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDashboardData } from '@/app/actions/dashboard'
import { deleteDietLog } from '@/app/actions/food-log'
import { DashboardClient } from '@/components/dashboard/dashboard-client'
import { HistoryCenter } from '@/components/history/history-center'
import { MealPhotoProvider } from '@/components/meal/meal-photo-context'
import { en } from '@/lib/i18n/dictionaries/en'
import { addDays, getTodayDate } from '@/lib/utils/date'

/**
 * Today and Record on the real server actions, over a fake database in which
 * any table can be made to fail.
 */
type Row = Record<string, unknown>
const { db, quickLog } = vi.hoisted(() => ({
  db: { tables: {} as Record<string, Record<string, unknown>[]>, down: new Set<string>() },
  quickLog: vi.fn(),
}))

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      const filters: ((row: Row) => boolean)[] = []
      let key = table
      const answer = (one: boolean) => {
        if (db.down.has(key) || db.down.has(table)) return { data: null, error: { message: 'connection lost' } }
        const rows = (db.tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)))
        return { data: one ? (rows[0] ?? null) : rows, error: null }
      }
      const add = (test: (row: Row) => boolean) => {
        filters.push(test)
        return builder
      }
      const builder = {
        select: (columns: string) => {
          // The plan and the targets are two reads of the same table.
          key = columns.includes('workout_plans') ? 'plan' : columns.includes('target_') ? 'targets' : table
          return builder
        },
        order: () => builder,
        limit: () => builder,
        eq: (column: string, value: unknown) => add((row) => row[column] === value),
        gte: (column: string, value: string) => add((row) => String(row[column]) >= value),
        lte: (column: string, value: string) => add((row) => String(row[column]) <= value),
        single: async () => answer(true),
        maybeSingle: async () => answer(true),
        then: (resolve: (result: unknown) => unknown) => resolve(answer(false)),
      }
      return builder
    },
  },
}))
vi.mock('@/lib/auth/require-user', () => ({ getUserIdOrNull: async () => 'user-1' }))
vi.mock('@/app/actions/quickLog', () => ({ quickLog }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({ deletePlan: vi.fn(), createCustomPlan: vi.fn(), setCurrentPlan: vi.fn() }))
vi.mock('@/app/actions/training', () => ({ finishTrainingSession: vi.fn() }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: vi.fn() }))
vi.mock('@/app/actions/settings', () => ({ updateDietPlan: vi.fn() }))
vi.mock('@/app/actions/food-log', () => ({ deleteDietLog: vi.fn(), saveDietLog: vi.fn(), updateDietLog: vi.fn() }))
vi.mock('@/app/actions/workout-log', () => ({
  deleteWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  createWorkoutLog: vi.fn(),
}))
vi.mock('@/components/layout/app-shell', () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))

const today = getTodayDate()
const food = (id: string, food_name: string, date = today) => ({
  id,
  user_id: 'user-1',
  date,
  food_name,
  calories: 600,
  protein: 40,
  carbs: 60,
  fat: 20,
  logged_at: `${date}T18:00:00.000Z`,
})
const plan = {
  id: 'plan-1',
  name: 'My plan',
  description: null,
  structure: {
    days: Array.from({ length: 7 }, () => ({
      name: 'Push',
      rest_day: false,
      exercises: [{ name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 10 }],
    })),
  },
}

const query = (retry: boolean | number = false) =>
  new QueryClient({ defaultOptions: { queries: { retry, staleTime: 30_000 } } })
const wrap = (client: QueryClient, page: ReactNode) =>
  render(
    <QueryClientProvider client={client}>
      <MealPhotoProvider>{page}</MealPhotoProvider>
    </QueryClientProvider>
  )

async function openToday() {
  const client = query()
  const initial = await getDashboardData()
  wrap(client, <DashboardClient userId="user-1" userName="Sam" initialDashboardData={initial} />)
  // Record is mounted beside Today but hidden, so roles only find Today.
  await act(async () => {})
  return { user: userEvent.setup({ delay: null }), client }
}
const retryButtons = () => screen.getAllByRole('button', { name: en.common.tryAgain })
const nothingLogged = () => screen.queryByRole('heading', { name: /nothing logged/i })
const buildPlan = () => screen.queryByRole('heading', { name: en.plans.ai.title })

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true
  db.down.clear()
  db.tables = {
    user_settings: [
      {
        user_id: 'user-1',
        target_calories: 1800,
        target_protein: 140,
        target_carbs: 180,
        target_fat: 60,
        workout_plans: plan,
        current_plan_start_date: null,
      },
    ],
    daily_stats: [
      { user_id: 'user-1', date: today, total_calories: 600, total_protein: 40, total_carbs: 60, total_fat: 20 },
    ],
    food_logs: [food('f1', 'Rice bowl'), food('f2', 'Old soup', addDays(today, -1))],
    workout_logs: [],
  }
  quickLog.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  MotionGlobalConfig.skipAnimations = false
  vi.restoreAllMocks()
})

describe('Today', () => {
  it.each(['food_logs', 'workout_logs'])(
    'says it could not load, not that nothing was logged, when %s cannot be read',
    async (table) => {
      db.down.add(table)
      const { user } = await openToday()

      expect(screen.getByRole('heading', { level: 2, name: en.common.loadFailed.today })).toBeInTheDocument()
      expect(nothingLogged()).not.toBeInTheDocument()
      // The one-tap examples are for a day known to be empty.
      expect(screen.queryByRole('button', { name: '2 eggs' })).not.toBeInTheDocument()
      // Logging still works, and the plan was read.
      expect(screen.getByRole('textbox', { name: en.logForm.quick.homeTitle })).toBeEnabled()
      expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()

      db.down.clear()
      await user.click(retryButtons()[0]!)
      expect(await screen.findByRole('button', { name: /edit rice bowl/i })).toBeInTheDocument()
      expect(screen.queryByText(en.common.loadFailed.today)).not.toBeInTheDocument()
    }
  )

  it("shows today in full when only the week's totals cannot be read", async () => {
    db.down.add('daily_stats')
    await openToday()
    expect(screen.getByRole('button', { name: /edit rice bowl/i })).toBeInTheDocument()
    expect(screen.queryByText(en.common.loadFailed.today)).not.toBeInTheDocument()
    expect(screen.getByText(en.common.loadFailed.week)).toBeInTheDocument()
  })

  it.each([
    ['is out of date', [{ user_id: 'user-1', date: today, total_calories: 100, total_protein: 1, calories_burned: 9 }]],
    ['has no row yet', []],
  ])('totals the listed entries when the daily_stats cache %s', async (_how, rows) => {
    db.tables.daily_stats = rows
    db.tables.food_logs!.push(food('f3', 'Omelette'))
    db.tables.workout_logs = [
      {
        id: 'w1',
        user_id: 'user-1',
        date: today,
        workout_name: 'Run',
        sets: null,
        duration_minutes: 30,
        calories_burned: 300,
        logged_at: `${today}T19:00:00.000Z`,
      },
    ]
    const data = (await getDashboardData())!
    expect(data.today).toMatchObject({
      total_calories: 1200,
      total_protein: 80,
      total_carbs: 120,
      total_fat: 40,
      calories_burned: 300,
      workout_duration: 30,
    })
    // The week's chart shows the same number for today.
    expect(data.weeklyTrend!.days.find((day) => day.isToday)).toMatchObject({
      kcalIntake: 1200,
      kcalBurn: 300,
      workoutMinutes: 30,
    })
    expect(data.weeklyTrend!.maxKcal).toBe(1200)
  })

  it('still says "Nothing logged yet" for a day that is really empty', async () => {
    db.tables.food_logs = []
    db.tables.daily_stats = []
    await openToday()
    expect(nothingLogged()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.common.tryAgain })).not.toBeInTheDocument()
  })

  it('confirms an entry logged while the day could not be shown', async () => {
    db.down.add('food_logs')
    const { user } = await openToday()
    quickLog.mockResolvedValue({
      success: true,
      items: [{ kind: 'food', id: 'f9', name: 'Eggs', calories: 150, protein: 12, carbs: 1, fat: 10 }],
    })
    await user.type(screen.getByRole('textbox', { name: en.logForm.quick.homeTitle }), '2 eggs{Enter}')
    expect(await screen.findByText(new RegExp(`^${en.logForm.quick.logged} ·`))).toBeInTheDocument()
  })

  it("never shows the default targets as the user's when theirs cannot be read", async () => {
    db.down.add('targets')
    const { user } = await openToday()

    expect(screen.getByText(en.common.loadFailed.targets)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('2,500')
    expect(document.body).not.toHaveTextContent('of 150 g')
    expect(document.body).not.toHaveTextContent('of 0 g')
    expect(screen.getByRole('region', { name: en.dashboard.panel.title })).toHaveTextContent('600 kcal eaten')

    db.down.clear()
    await user.click(retryButtons()[0]!)
    expect(await screen.findByText(/of 140 g/)).toBeInTheDocument()
  })

  it('never offers a new plan when the plan cannot be read', async () => {
    db.down.add('plan')
    const { user } = await openToday()

    expect(screen.getByText(en.common.loadFailed.plan)).toBeInTheDocument()
    expect(buildPlan()).not.toBeInTheDocument()

    db.down.clear()
    await user.click(retryButtons()[0]!)
    expect(await screen.findByRole('button', { name: /start/i })).toBeInTheDocument()
  })

  it('offers a new plan to a user who has none', async () => {
    db.tables.user_settings![0]!.workout_plans = null
    await openToday()
    expect(buildPlan()).toBeInTheDocument()
  })

  it('keeps everything on screen when a later read fails, and says so', async () => {
    const { client } = await openToday()
    for (const table of ['food_logs', 'targets', 'plan', 'daily_stats']) db.down.add(table)
    await act(async () => void (await client.invalidateQueries({ queryKey: ['dashboard'] })))

    expect(await screen.findByText(en.common.loadFailed.stale)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /edit rice bowl/i })).toBeInTheDocument()
    expect(screen.getAllByText('/140g')).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()
    expect(buildPlan()).not.toBeInTheDocument()
  })

  it('keeps the listed meals when "Today\'s meals" cannot be read again', async () => {
    const { user, client } = await openToday()
    db.down.add('food_logs')
    await user.click(screen.getByRole('button', { name: /today's meals/i }))
    await act(async () => void (await client.invalidateQueries({ queryKey: ['nutrition', today] })))

    const sheet = within(screen.getByRole('dialog'))
    expect(await sheet.findByText(en.common.loadFailed.stale)).toBeInTheDocument()
    expect(sheet.getByText('Rice bowl')).toBeInTheDocument()
    expect(sheet.queryByText(en.nutrition.empty.title)).not.toBeInTheDocument()
  })
})

describe('Record', () => {
  const openRecord = () => {
    const client = query()
    wrap(client, <HistoryCenter userId="user-1" />)
    return { user: userEvent.setup({ delay: null }), client }
  }

  it.each(['food_logs', 'workout_logs'])('says it could not load the day when %s cannot be read', async (table) => {
    db.down.add(table)
    const { user } = openRecord()
    expect(await screen.findByRole('heading', { name: en.history.loadFailed })).toBeInTheDocument()
    expect(nothingLogged()).not.toBeInTheDocument()

    // Nor do the trends turn a failed week into an empty one.
    await user.click(screen.getAllByRole('button', { name: en.history.trends })[0]!)
    const sheet = within(await screen.findByRole('dialog'))
    expect(sheet.getByText(en.common.loadFailed.week)).toBeInTheDocument()
    expect(sheet.queryByText(/nothing logged/i)).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    db.down.clear()
    await user.click(retryButtons()[0]!)
    expect(await screen.findByText('Rice bowl')).toBeInTheDocument()
  })

  it('shows the meals without made-up targets when only the targets cannot be read', async () => {
    db.down.add('targets')
    openRecord()
    expect(await screen.findByText('Rice bowl')).toBeInTheDocument()
    expect(screen.getByText(en.common.loadFailed.targets)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('2,500')
    expect(document.body).not.toHaveTextContent('/150g')
  })

  it('keeps the days it has when a later read fails', async () => {
    const { client } = openRecord()
    expect(await screen.findByText('Rice bowl')).toBeInTheDocument()
    db.down.add('food_logs')
    await act(async () => void (await client.invalidateQueries({ queryKey: ['nutrition', 'range'] })))
    await waitFor(() => expect(screen.getByText(en.common.loadFailed.stale)).toBeInTheDocument())
    expect(screen.getByText('Rice bowl')).toBeInTheDocument()
  })
})

describe('someone new', () => {
  const text = en.dashboard.firstStep
  const planLink = () => screen.queryByRole('button', { name: text.plan })
  const example = () => screen.queryByRole('button', { name: /^Try “/ })
  const bar = () => screen.getByRole('textbox', { name: en.logForm.quick.homeTitle })

  beforeEach(() => {
    db.tables.user_settings![0]!.workout_plans = null
    db.tables.food_logs = []
    db.tables.daily_stats = []
  })

  it('gets one example that fills the bar without sending, and the plan as a link', async () => {
    const { user } = await openToday()
    await user.click((await screen.findByRole('button', { name: /^Try “/ }))!)

    expect(text.tryExample((bar() as HTMLInputElement).value)).toMatch(/^Try “.+”$/)
    expect((bar() as HTMLInputElement).value).not.toBe('')
    expect(bar()).toHaveFocus()
    expect(quickLog).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '2 eggs' })).not.toBeInTheDocument()
    expect(buildPlan()).not.toBeInTheDocument()
    // It says how to send it, also while the example is being changed.
    expect(screen.getByText(text.send)).toBeInTheDocument()
    expect(screen.queryByText(en.logForm.photo.note.hint)).not.toBeInTheDocument()
    await user.type(bar(), ' and juice')
    expect(screen.getByText(text.send)).toBeInTheDocument()
    await user.clear(bar())
    await user.type(bar(), 'soup')
    expect(screen.getByText(en.logForm.photo.note.hint)).toBeInTheDocument()

    await user.click(planLink()!)
    expect(buildPlan()).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: en.plans.ai.title })).toHaveFocus()
  })

  it('gets the plan prompt back after the first log', async () => {
    const { user } = await openToday()
    expect(await screen.findByRole('button', { name: /^Try “/ })).toBeInTheDocument()
    quickLog.mockImplementation(async () => {
      db.tables.food_logs = [food('f9', 'Eggs')]
      return {
        success: true,
        items: [{ kind: 'food', id: 'f9', name: 'Eggs', calories: 600, protein: 40, carbs: 60, fat: 20 }],
      }
    })
    await user.type(bar(), 'eggs{Enter}')

    await waitFor(() => expect(buildPlan()).toBeInTheDocument())
    expect(planLink()).not.toBeInTheDocument()
    expect(example()).not.toBeInTheDocument()
  })

  it.each(['food', 'workout'])('is not a user who logged %s earlier this week', async (kind) => {
    const date = addDays(today, -3)
    if (kind === 'food') db.tables.food_logs = [food('f2', 'Old soup', date)]
    else
      db.tables.workout_logs = [
        {
          id: 'w1',
          user_id: 'user-1',
          date,
          workout_name: 'Run',
          duration_minutes: 30,
          calories_burned: 300,
          logged_at: `${date}T18:00:00.000Z`,
        },
      ]
    await openToday()
    await waitFor(() => expect(buildPlan()).toBeInTheDocument())
    expect(example()).not.toBeInTheDocument()
  })

  it.each(['food_logs', 'workout_logs', 'daily_stats', 'targets', 'plan'])(
    'is not a user whose %s could not be read',
    async (table) => {
      db.down.add(table)
      await openToday()
      await act(async () => {})
      expect(example()).not.toBeInTheDocument()
      expect(planLink()).not.toBeInTheDocument()
    }
  )

  it.each(['food_logs', 'workout_logs'])('is not a user whose earlier days could not be read (%s)', async (table) => {
    const client = query()
    const initial = await getDashboardData()
    db.down.add(table)
    wrap(client, <DashboardClient userId="user-1" userName="Sam" initialDashboardData={initial} />)
    await waitFor(() => expect(buildPlan()).toBeInTheDocument())
    expect(example()).not.toBeInTheDocument()
    // An ordinary empty day, as before.
    expect(screen.getByRole('button', { name: '2 eggs' })).toBeInTheDocument()
  })

  describe('the plan box, once shown,', () => {
    const goal = () => screen.getByRole('textbox', { name: en.plans.ai.title })

    it('keeps its text when a failed week is read after all', async () => {
      const client = query()
      const initial = await getDashboardData()
      db.down.add('food_logs')
      wrap(client, <DashboardClient userId="user-1" userName="Sam" initialDashboardData={initial} />)
      await waitFor(() => expect(buildPlan()).toBeInTheDocument())
      const user = userEvent.setup({ delay: null })
      await user.type(goal(), 'build muscle')

      db.down.clear()
      await act(async () => void (await client.refetchQueries({ queryKey: ['nutrition', 'range'] })))
      expect(await screen.findByRole('button', { name: /^Try “/ })).toBeInTheDocument()
      expect(goal()).toHaveValue('build muscle')
      expect(planLink()).not.toBeInTheDocument()
    })

    it('keeps its text when the first log is removed again', async () => {
      const { user } = await openToday()
      await screen.findByRole('button', { name: /^Try “/ })
      quickLog.mockImplementation(async () => {
        db.tables.food_logs = [food('f9', 'Eggs')]
        return {
          success: true,
          items: [{ kind: 'food', id: 'f9', name: 'Eggs', calories: 600, protein: 40, carbs: 60, fat: 20 }],
        }
      })
      vi.mocked(deleteDietLog).mockImplementation(async () => {
        db.tables.food_logs = []
        return { success: true }
      })
      await user.type(bar(), 'eggs{Enter}')
      await waitFor(() => expect(buildPlan()).toBeInTheDocument())
      await user.type(goal(), 'build muscle')

      await user.click(await screen.findByRole('button', { name: en.dashboard.result.undo }))
      expect(await screen.findByRole('button', { name: /^Try “/ })).toBeInTheDocument()
      expect(goal()).toHaveValue('build muscle')
      expect(planLink()).not.toBeInTheDocument()
    })
  })

  it('is not a user who is offline before the week was read', async () => {
    const initial = await getDashboardData()
    onlineManager.setOnline(false)
    try {
      wrap(query(), <DashboardClient userId="user-1" userName="Sam" initialDashboardData={initial} />)
      await waitFor(() => expect(buildPlan()).toBeInTheDocument())
      expect(planLink()).not.toBeInTheDocument()
      expect(example()).not.toBeInTheDocument()
    } finally {
      onlineManager.setOnline(true)
    }
  })
})

describe('the example for someone new', () => {
  it('fits the time of day, as the headline does', () => {
    const at = en.dashboard.firstStep.example
    expect(at(8 * 60)).toMatch(/eggs/)
    expect(at(13 * 60)).toMatch(/sandwich/)
    expect(at(19 * 60)).toMatch(/salmon/i)
  })
})
