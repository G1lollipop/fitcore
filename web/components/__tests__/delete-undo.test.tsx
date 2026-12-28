import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionGlobalConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDashboardData } from '@/app/actions/dashboard'
import { DashboardClient } from '@/components/dashboard/dashboard-client'
import { MealPhotoProvider } from '@/components/meal/meal-photo-context'
import { Toaster } from '@/components/ui/toaster'
import { toast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { addDays, getTodayDate } from '@/lib/utils/date'
import { trackSave } from '@/lib/utils/pending-saves'

/** Today, "Today's meals" and Record on the real server actions, over a fake database. */
type Row = Record<string, unknown>
type Write = 'insert' | 'delete'
/** What becomes of the next writes: `before` never arrives, `after` loses only the answer. */
type Fate = 'before' | 'after' | 'refused' | Promise<void>
const { db, quickLog, session } = vi.hoisted(() => ({
  session: { userId: 'user-1' },
  db: {
    tables: {} as Record<string, Record<string, unknown>[]>,
    writes: [] as string[],
    fate: { insert: [] as unknown[], delete: [] as unknown[] },
  },
  quickLog: vi.fn(),
}))

vi.mock('@/lib/supabaseClient', () => {
  const lost = () => new TypeError('Failed to fetch')
  async function write(kind: Write, table: string, apply: () => { data: unknown; error: unknown }) {
    const fate = db.fate[kind].shift() as Fate | undefined
    db.writes.push(`${kind} ${table}`)
    if (fate instanceof Promise) await fate
    if (fate === 'before') throw lost()
    if (fate === 'refused') return { data: null, error: { code: 'XX000', message: 'no' } }
    const result = apply()
    if (fate === 'after') throw lost()
    return result
  }
  return {
    supabase: {
      rpc: async () => {
        const sum = (rows: Row[], key: string) => rows.reduce((n, row) => n + Number(row[key]), 0)
        const { food_logs: foods, workout_logs: workouts } = db.tables as Record<string, Row[]>
        db.tables.daily_stats = [...new Set([...foods!, ...workouts!].map((row) => row.date))].map((date) => {
          const f = foods!.filter((row) => row.date === date)
          const w = workouts!.filter((row) => row.date === date)
          return {
            user_id: 'user-1',
            date,
            total_calories: sum(f, 'calories'),
            total_protein: sum(f, 'protein'),
            total_carbs: sum(f, 'carbs'),
            total_fat: sum(f, 'fat'),
            calories_burned: sum(w, 'calories_burned'),
            workout_duration: sum(w, 'duration_minutes'),
          }
        })
        return { error: null }
      },
      from: (table: string) => {
        const filters: ((row: Row) => boolean)[] = []
        let columns = '*'
        let deleting = false
        const matching = () => (db.tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)))
        const pick = (row: Row) => {
          if (columns === '*' || columns.includes('!')) return row
          const out: Row = {}
          for (const column of columns.split(',').map((c) => c.trim())) {
            if (column.startsWith('workout_set_logs')) {
              out.workout_set_logs = db.tables.workout_set_logs!.filter((set) => set.workout_log_id === row.id)
            } else out[column] = row[column]
          }
          return out
        }
        const run = async () => {
          if (!deleting) return { data: matching().map(pick), error: null }
          return write('delete', table, () => {
            const gone = matching()
            db.tables[table] = db.tables[table]!.filter((row) => !gone.includes(row))
            return { data: gone.map(pick), error: null }
          })
        }
        const one = async () => {
          const { data, error } = await run()
          return { data: (data as Row[] | null)?.[0] ?? null, error }
        }
        const add = (test: (row: Row) => boolean) => {
          filters.push(test)
          return builder
        }
        const builder = {
          select: (value: string) => {
            columns = value
            return builder
          },
          delete: () => {
            deleting = true
            return builder
          },
          insert: (row: Row) =>
            write('insert', table, () => {
              if (db.tables[table]!.some((other) => other.id === row.id)) {
                return { data: null, error: { code: '23505', message: 'duplicate key' } }
              }
              db.tables[table]!.push({ ...row })
              return { data: null, error: null }
            }),
          order: () => builder,
          limit: () => builder,
          eq: (column: string, value: unknown) => add((row) => row[column] === value),
          gte: (column: string, value: string) => add((row) => String(row[column]) >= value),
          lte: (column: string, value: string) => add((row) => String(row[column]) <= value),
          single: one,
          maybeSingle: one,
          then: (done: (result: unknown) => unknown, failed: (error: unknown) => unknown) => run().then(done, failed),
        }
        return builder
      },
    },
  }
})
vi.mock('@/lib/auth/require-user', () => ({
  getUserIdOrNull: async () => session.userId,
  authedUserId: async () => ({ ok: true, userId: session.userId, isGuest: false }),
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog }))
vi.mock('@/app/actions/generatePlan', () => ({ previewWorkoutPlan: vi.fn(), generateWorkoutPlan: vi.fn() }))
vi.mock('@/app/actions/plans', () => ({ deletePlan: vi.fn(), createCustomPlan: vi.fn(), setCurrentPlan: vi.fn() }))
vi.mock('@/app/actions/training', () => ({ finishTrainingSession: vi.fn() }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: vi.fn() }))
vi.mock('@/app/actions/settings', () => ({ updateDietPlan: vi.fn() }))
vi.mock('@/components/layout/app-shell', () => ({
  AppShell: ({ children, onNavChange }: { children: ReactNode; onNavChange: (id: string) => void }) => (
    <>
      <button onClick={() => onNavChange('dashboard')}>Today tab</button>
      <button onClick={() => onNavChange('nutrition')}>Record tab</button>
      {children}
    </>
  ),
}))
vi.mock('@/components/dashboard/coach-ask-bar', () => ({ CoachAskBar: () => null }))

const today = getTodayDate()
const yesterday = addDays(today, -1)
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const food = (n: number, food_name: string, calories: number, date = today) => ({
  id: uuid(n),
  user_id: 'user-1',
  date,
  food_name,
  calories,
  protein: 40,
  carbs: 60,
  fat: 20,
  logged_at: `${date}T18:05:00.123456+00:00`,
})
const workout = (n: number, workout_name: string, extra: Row = {}) => ({
  id: uuid(n),
  user_id: 'user-1',
  date: today,
  workout_name,
  sets: 3,
  duration_minutes: 30,
  calories_burned: 250,
  plan_id: null,
  day_id: null,
  session_revision: null,
  logged_at: `${today}T17:00:00+00:00`,
  ...extra,
})
const RICE = food(1, 'Rice bowl', 600)
const EGGS = food(2, 'Two eggs', 200)
const RUN = workout(3, 'Morning run')
const PUSH = workout(4, 'Push day', { session_revision: 7 })
const text = en.deleteEntry

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })

async function start(userId = 'user-1', client = newClient()) {
  session.userId = userId
  const initial = await getDashboardData()
  const view = render(
    <QueryClientProvider client={client}>
      <MealPhotoProvider>
        <DashboardClient userId={userId} userName="Sam" initialDashboardData={initial} />
      </MealPhotoProvider>
      <Toaster />
    </QueryClientProvider>
  )
  await waitFor(() => expect(client.isFetching()).toBe(0))
  // Without the app's CSS the messages inherit `pointer-events` from the body, which an
  // open dialog switches off, and jsdom can answer with that value after it closed.
  return { user: userEvent.setup({ delay: null, pointerEventsCheck: 0 }), client, ...view }
}
type User = Awaited<ReturnType<typeof start>>['user']

// `hidden`: an open sheet hides the messages from the accessibility tree.
const undoButton = () => screen.findByRole('button', { name: text.undo, hidden: true })
const row = (name: string) => screen.queryByRole('button', { name: new RegExp(`^(Edit|Open) ${name}`) })
const eaten = (calories: string) =>
  waitFor(() => expect(screen.getAllByTestId('calories-eaten')[0]!.textContent).toBe(`${calories} eaten`))
const stored = (table: string, id: string) => db.tables[table]!.filter((r) => r.id === id)
const count = (kind: string) => db.writes.filter((w) => w === kind).length
const idle = (client: QueryClient) => waitFor(() => expect(client.isFetching()).toBe(0))

/** The ways to an entry's Delete. Each ends with the tap on it. */
const fromTodayEditor = (name: string, button: string) => async (user: User) => {
  await user.click(row(name)!)
  await user.click(await screen.findByRole('button', { name: button }))
}
const inMeals = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /today's meals/i }))
  return within(await screen.findByRole('dialog'))
}

// jsdom has no pointer capture, which the message asks about on every tap.
Element.prototype.hasPointerCapture ??= () => false

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true
  act(() => toast({}).dismiss())
  db.writes = []
  db.fate = { insert: [], delete: [] }
  db.tables = {
    user_settings: [
      { user_id: 'user-1', target_calories: 2000, target_protein: 140, target_carbs: 180, target_fat: 60 },
    ],
    daily_stats: [
      {
        user_id: 'user-1',
        date: today,
        total_calories: 800,
        total_protein: 80,
        total_carbs: 120,
        total_fat: 40,
        calories_burned: 500,
        workout_duration: 60,
      },
    ],
    food_logs: [{ ...RICE }, { ...EGGS }, food(5, 'Old soup', 300, yesterday)],
    workout_logs: [{ ...RUN }, { ...PUSH }],
    workout_set_logs: [
      { workout_log_id: PUSH.id, exercise_name: 'Bench Press', set_number: 1, weight_kg: 70, reps: 8 },
    ],
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  MotionGlobalConfig.skipAnimations = false
  vi.restoreAllMocks()
})

describe('food: gone at once, and back exactly as it was', () => {
  it.each([
    ["Today's editor", fromTodayEditor('Rice bowl', text.deleteFood)],
    [
      "a row of Today's meals",
      async (user: User) => {
        await user.click((await inMeals(user)).getByRole('button', { name: 'Delete Rice bowl' }))
      },
    ],
    [
      "the editor in Today's meals",
      async (user: User) => {
        await user.click((await inMeals(user)).getByRole('button', { name: /^Edit Rice bowl/ }))
        await user.click(await screen.findByRole('button', { name: text.deleteFood }))
      },
    ],
    [
      'a row of Record',
      async (user: User) => {
        await user.click(screen.getByText('Record tab'))
        await user.click(await screen.findByRole('button', { name: 'Delete Rice bowl' }))
      },
    ],
    [
      "Record's editor",
      async (user: User) => {
        await user.click(screen.getByText('Record tab'))
        await fromTodayEditor('Rice bowl', text.deleteFood)(user)
      },
    ],
  ])('from %s', async (_, tapDelete) => {
    const { user, client } = await start()
    await eaten('800')
    await tapDelete(user)

    await eaten('200')
    expect(screen.queryByText('Rice bowl', { selector: 'button *' })).not.toBeInTheDocument()
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([]))

    await user.click(await undoButton())
    await eaten('800')
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([RICE]))
    await idle(client)
    expect(count('delete food_logs')).toBe(1)
    expect(count('insert food_logs')).toBe(1)
    expect(db.tables.daily_stats!.find((d) => d.date === today)).toMatchObject({ total_calories: 800 })
    // And a read agrees.
    await act(async () => void (await client.refetchQueries()))
    await eaten('800')
  })

  it('on an earlier day, from Record', async () => {
    const { user } = await start()
    await user.click(screen.getByText('Record tab'))
    await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
    await user.click(await screen.findByRole('button', { name: 'Delete Old soup' }))
    await waitFor(() => expect(row('Old soup')).not.toBeInTheDocument())
    await user.click(await undoButton())
    await waitFor(() => expect(row('Old soup')).toBeInTheDocument())
    await waitFor(() => expect(stored('food_logs', uuid(5))).toEqual([food(5, 'Old soup', 300, yesterday)]))
    expect(screen.getAllByTestId('calories-eaten')[0]).toHaveTextContent('800 eaten')
  })
})

it('keeps an unchecked estimate yellow through delete and Undo, also from another tab', async () => {
  const { user, container } = await start()
  quickLog.mockImplementation(async () => {
    db.tables.food_logs!.push(food(6, 'Pancakes', 450))
    return {
      success: true,
      items: [{ kind: 'food', id: uuid(6), name: 'Pancakes', calories: 450, protein: 40, carbs: 60, fat: 20 }],
    }
  })
  await user.type(screen.getByRole('textbox', { name: en.logForm.quick.homeTitle }), 'pancakes{Enter}')
  await eaten('1,250')
  expect(container.querySelectorAll('mark').length).toBeGreaterThan(0)

  await fromTodayEditor('Pancakes', text.deleteFood)(user)
  await eaten('800')
  expect(container.querySelector('mark')).not.toBeInTheDocument()

  await user.click(screen.getByText('Record tab'))
  await user.click(await undoButton())
  const back = await waitFor(() => {
    expect(row('Pancakes')).toBeInTheDocument()
    return row('Pancakes')!
  })
  expect(back.querySelector('mark')).toHaveTextContent('450')
  await user.click(screen.getByText('Today tab'))
  await eaten('1,250')
  expect(row('Pancakes')!.querySelector('mark')).toHaveTextContent('450')
})

it.each([en.dashboard.result.done, en.dashboard.result.undo])(
  'keeps a deleted estimate unchecked when the rest of its log is settled with "%s"',
  async (button) => {
    const { user } = await start()
    quickLog.mockImplementation(async () => {
      db.tables.food_logs!.push(food(6, 'Pancakes', 450), food(7, 'Orange juice', 110))
      const item = (n: number, name: string, calories: number) => ({
        kind: 'food',
        id: uuid(n),
        name,
        calories,
        protein: 40,
        carbs: 60,
        fat: 20,
      })
      return { success: true, items: [item(6, 'Pancakes', 450), item(7, 'Orange juice', 110)] }
    })
    await user.type(screen.getByRole('textbox', { name: en.logForm.quick.homeTitle }), 'pancakes, orange juice{Enter}')
    await eaten('1,360')
    // Of several foods a tap opens the portions first, with the editor behind Edit.
    await user.click(screen.getByRole('button', { name: /^Change how much you had.*Pancakes/ }))
    await fromTodayEditor('Pancakes', text.deleteFood)(user)
    await eaten('910')

    // The message about the deleted one has an Undo as well.
    const panel = screen.getByRole('region', { name: en.dashboard.result.title })
    await user.click(within(panel).getByRole('button', { name: button }))
    await waitFor(() => expect(panel).not.toBeInTheDocument())
    await user.click(await screen.findByRole('button', { name: text.undoAlt('Pancakes') }).catch(undoButton))

    const back = await waitFor(() => {
      expect(row('Pancakes')).toBeInTheDocument()
      return row('Pancakes')!
    })
    expect(back.querySelector('mark')).toHaveTextContent('450')
    expect(row('Orange juice')?.querySelector('mark') ?? null).toBeNull()
    await waitFor(() => expect(stored('food_logs', uuid(6))).toHaveLength(1))
  }
)

describe('workouts', () => {
  it('brings back one without sets, from its editor on Today', async () => {
    const { user, client } = await start()
    await fromTodayEditor('Morning run', text.deleteWorkout)(user)
    await waitFor(() => expect(row('Morning run')).not.toBeInTheDocument())
    const totals = () => client.getQueryData<{ today: Row }>(['dashboard', 'today'])!.today
    expect(totals()).toMatchObject({ calories_burned: 250, workout_duration: 30 })
    await user.click(await undoButton())
    await waitFor(() => expect(row('Morning run')).toBeInTheDocument())
    expect(totals()).toMatchObject({ calories_burned: 500, workout_duration: 60 })
    await waitFor(() =>
      expect(stored('workout_logs', RUN.id)[0]).toMatchObject({
        logged_at: RUN.logged_at,
        date: today,
        workout_name: 'Morning run',
        sets: 3,
        duration_minutes: 30,
        calories_burned: 250,
      })
    )
  })

  it('asks before deleting a training session, and offers no Undo', async () => {
    const { user, client } = await start()
    // Read earlier: "last time" for a minimized workout, and Trends.
    const history = [
      ['training-history', 'user-1', 'running'],
      ['progress', 'user-1', today],
    ]
    for (const key of history) client.setQueryData(key, [])
    const old = () => history.map((key) => client.getQueryState(key)!.isInvalidated)
    await fromTodayEditor('Push day', text.deleteWorkout)(user)
    const ask = await screen.findByRole('dialog', { name: text.confirmTitle('Push day') })
    expect(ask).toHaveTextContent(text.confirmDesc)
    expect(db.writes).toEqual([])

    // Cancel leads back to the editor, with nothing deleted.
    await user.click(within(ask).getByRole('button', { name: en.common.cancel }))
    await user.click(await screen.findByRole('button', { name: text.deleteWorkout }))
    await user.click(await screen.findByRole('button', { name: en.common.delete }))
    await waitFor(() => expect(stored('workout_logs', PUSH.id)).toEqual([]))
    expect(await screen.findByText(text.deleted)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.undo })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(row('Push day')).not.toBeInTheDocument()
    await waitFor(() => expect(old()).toEqual([true, true]))
  })

  it('leaves the training history alone when a food is deleted', async () => {
    const { user, client } = await start()
    client.setQueryData(['training-history', 'user-1', 'running'], [])
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([]))
    await idle(client)
    expect(client.getQueryState(['training-history', 'user-1', 'running'])!.isInvalidated).toBe(false)
  })

  it('puts back and asks about one whose sets only the server knew of', async () => {
    db.tables.workout_logs = [workout(4, 'Push day')]
    const { user } = await start()
    await user.click(screen.getByText('Record tab'))
    await user.click(await screen.findByRole('button', { name: 'Delete Push day' }))
    const ask = await screen.findByRole('dialog', { name: text.confirmTitle('Push day') })
    expect(db.writes).toEqual([])
    await user.click(within(ask).getByRole('button', { name: en.common.cancel }))
    expect(row('Push day')).toBeInTheDocument()
  })
})

describe('without an answer', () => {
  const deleteRice = fromTodayEditor('Rice bowl', text.deleteFood)

  it('puts the entry back and says so when the delete never arrives', async () => {
    db.fate.delete = ['before', 'before']
    const { user } = await start()
    await deleteRice(user)
    expect(await screen.findByText(text.deleteFailed)).toBeInTheDocument()
    expect(screen.getByText(text.deleteLost)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.undo })).not.toBeInTheDocument()
    await eaten('800')
    expect(row('Rice bowl')).toBeInTheDocument()
  })

  it('puts the entry back with the reason when the delete is refused', async () => {
    db.fate.delete = ['refused']
    const { user } = await start()
    await deleteRice(user)
    expect(await screen.findByText(en.errors.DB_DELETE_FAILED)).toBeInTheDocument()
    await eaten('800')
    expect(count('delete food_logs')).toBe(1)
  })

  it('accepts a delete whose answer was lost, and can still undo it', async () => {
    db.fate.delete = ['after']
    const { user } = await start()
    await deleteRice(user)
    await waitFor(() => expect(count('delete food_logs')).toBe(2))
    await eaten('200')
    expect(screen.queryByText(text.deleteFailed)).not.toBeInTheDocument()
    await user.click(await undoButton())
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([RICE]))
    await eaten('800')
  })

  it('restores once when the answer to Undo was lost', async () => {
    db.fate.insert = ['after']
    const { user } = await start()
    await deleteRice(user)
    await user.click(await undoButton())
    expect(await screen.findByText(text.restored)).toBeInTheDocument()
    expect(stored('food_logs', RICE.id)).toEqual([RICE])
    await eaten('800')
  })

  it('says when Undo failed, and tries again on request', async () => {
    db.fate.insert = ['before', 'before']
    const { user } = await start()
    await deleteRice(user)
    await user.click(await undoButton())
    expect(await screen.findByText(text.undoFailed)).toBeInTheDocument()
    await eaten('200')
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([RICE]))
    await eaten('800')
  })
})

describe('quick taps', () => {
  it('sends one delete and one restore for double taps', async () => {
    const { user } = await start()
    await user.click(screen.getByText('Record tab'))
    await user.dblClick(await screen.findByRole('button', { name: 'Delete Rice bowl' }))
    await user.dblClick(await undoButton())
    await waitFor(() => expect(row('Rice bowl')).toBeInTheDocument())
    await waitFor(() => expect(count('insert food_logs')).toBe(1))
    expect(count('delete food_logs')).toBe(1)
    expect(stored('food_logs', RICE.id)).toHaveLength(1)
  })

  // The next row moves under the finger, so a double tap lands on two trash icons.
  it.each([
    [
      'Record',
      async (user: User) => {
        await user.click(screen.getByText('Record tab'))
        return async () => (await screen.findAllByRole('button', { name: /^Delete / }))[0]!
      },
    ],
    [
      "Today's meals",
      async (user: User) => {
        const sheet = await inMeals(user)
        return async () => sheet.getAllByRole('button', { name: /^Delete / })[0]!
      },
    ],
  ])('deletes one entry for a double tap on the first trash icon in %s', async (_, open) => {
    db.tables.workout_logs = []
    const { user } = await start()
    const firstTrash = await await open(user)
    const first = await firstTrash()
    await user.click(first)
    const next = await firstTrash()
    expect(next).not.toBe(first)
    await user.click(next)
    await waitFor(() => expect(count('delete food_logs')).toBe(1))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 550))))
    expect(count('delete food_logs')).toBe(1)
    expect(db.tables.food_logs!.filter((r) => r.date === today)).toHaveLength(1)

    // Half a second later it is a delete of its own.
    await user.click(await firstTrash())
    await waitFor(() => expect(count('delete food_logs')).toBe(2))
  })

  it('waits for the delete when Undo comes before its answer', async () => {
    let arrive = () => {}
    db.fate.delete = [new Promise<void>((resolve) => (arrive = resolve))]
    const { user } = await start()
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await eaten('200')
    await user.click(await undoButton())
    await eaten('800')
    expect(count('insert food_logs')).toBe(0)
    await act(async () => arrive())
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([RICE]))
    await eaten('800')
    expect(db.writes).toEqual(['delete food_logs', 'insert food_logs'])
  })

  it('waits for a correction still being saved, and brings back what it stored', async () => {
    const { user } = await start()
    let saved = () => {}
    void trackSave(RICE.id, new Promise<void>((resolve) => (saved = resolve)))
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await eaten('200')
    expect(db.writes).toEqual([])
    db.tables.food_logs!.find((r) => r.id === RICE.id)!.calories = 300
    await act(async () => saved())
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([]))
    await user.click(await undoButton())
    await eaten('500')
    await waitFor(() => expect(stored('food_logs', RICE.id)[0]).toMatchObject({ calories: 300 }))
  })

  it('ends deleted when the entry is deleted again while Undo is on its way', async () => {
    let arrive = () => {}
    db.fate.insert = [new Promise<void>((resolve) => (arrive = resolve))]
    const { user } = await start()
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await user.click(await undoButton())
    await waitFor(() => expect(count('insert food_logs')).toBe(1))
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await act(async () => arrive())
    await waitFor(() => expect(count('delete food_logs')).toBe(2))
    expect(stored('food_logs', RICE.id)).toEqual([])
    await eaten('200')
  })
})

describe('two messages at once', () => {
  it('keeps the Undo of a second delete when the first one fails late', async () => {
    let refuse = () => {}
    db.fate.delete = [
      new Promise<void>((_, reject) => (refuse = () => reject(new TypeError('Failed to fetch')))),
      undefined,
      'before',
    ]
    const { user } = await start()
    await fromTodayEditor('Rice bowl', text.deleteFood)(user)
    await waitFor(() => expect(row('Rice bowl')).not.toBeInTheDocument())
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 550))))
    await fromTodayEditor('Two eggs', text.deleteFood)(user)
    await waitFor(() => expect(stored('food_logs', EGGS.id)).toEqual([]))
    await act(async () => refuse())

    expect(await screen.findByText(text.deleteFailed)).toBeInTheDocument()
    await user.click(await undoButton())
    await waitFor(() => expect(stored('food_logs', EGGS.id)).toEqual([EGGS]))
    await eaten('800')
    expect(stored('food_logs', RICE.id)).toEqual([RICE])
  })
})

describe('with Today closed for another page of the app', () => {
  const deleteRice = fromTodayEditor('Rice bowl', text.deleteFood)
  /** Only the messages stay, as on the page that recalculates the targets. */
  const leave = async () => {
    const page = await start()
    await deleteRice(page.user)
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([]))
    await idle(page.client)
    page.unmount()
    const other = render(<Toaster />)
    return { ...page, other }
  }

  it('shows an entry brought back there when Today opens again', async () => {
    const { user, client, other } = await leave()
    await user.click(await undoButton())
    expect(await screen.findByText(text.restored)).toBeInTheDocument()
    other.unmount()
    await start('user-1', client)
    await eaten('800')
    expect(row('Rice bowl')).toBeInTheDocument()
  })

  it('reads nothing on the page of someone who signed in before the answer', async () => {
    let arrive = () => {}
    db.fate.insert = [new Promise<void>((resolve) => (arrive = resolve))]
    const { user, client, other } = await leave()
    await user.click(await undoButton())
    await waitFor(() => expect(count('insert food_logs')).toBe(1))
    other.unmount()
    client.clear() // As the sign-in page does.
    await start('user-2', client)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await act(async () => arrive())
    await waitFor(() => expect(stored('food_logs', RICE.id)).toHaveLength(1))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))))
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.queryByText('Rice bowl')).not.toBeInTheDocument()
    expect(screen.queryByText(text.restored)).not.toBeInTheDocument()
  })
})

describe('when someone else signs in', () => {
  const deleteRice = fromTodayEditor('Rice bowl', text.deleteFood)

  it('takes the Undo away when their page opens', async () => {
    const first = await start()
    await deleteRice(first.user)
    await undoButton()
    first.unmount()
    await start('user-2')
    await waitFor(() => expect(screen.queryByRole('button', { name: text.undo })).not.toBeInTheDocument())
    expect(screen.queryByText('Rice bowl')).not.toBeInTheDocument()
  })

  it('stores nothing for them if it is tapped before that', async () => {
    const { user } = await start()
    await deleteRice(user)
    await waitFor(() => expect(stored('food_logs', RICE.id)).toEqual([]))
    session.userId = 'user-2'
    await user.click(await undoButton())
    expect(await screen.findByText(en.errors.DIFFERENT_USER)).toBeInTheDocument()
    expect(db.writes).toEqual(['delete food_logs'])
    expect(stored('food_logs', RICE.id)).toEqual([])
  })

  it('says nothing on their page about a delete that fails afterwards', async () => {
    let refuse = () => {}
    db.fate.delete = [
      new Promise<void>((_, reject) => (refuse = () => reject(new TypeError('Failed to fetch')))),
      'before',
    ]
    const first = await start()
    await deleteRice(first.user)
    await waitFor(() => expect(count('delete food_logs')).toBe(1))
    first.unmount()
    const second = await start('user-2')
    await act(async () => refuse())
    await waitFor(() => expect(count('delete food_logs')).toBe(2))
    await idle(second.client)
    expect(screen.queryByText(text.deleteFailed)).not.toBeInTheDocument()
    expect(screen.queryByText('Rice bowl')).not.toBeInTheDocument()
  })
})
