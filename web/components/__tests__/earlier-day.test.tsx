import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
import { addDays, formatDayLabel, getTodayDate, zonedWallTime } from '@/lib/utils/date'

/** Record and Today on the real server actions, over a fake database and a fake AI. */
type Row = Record<string, unknown>
const { db, ask, charge } = vi.hoisted(() => ({
  db: {
    tables: {} as Record<string, Record<string, unknown>[]>,
    requests: new Map<string, { hash: unknown; result: unknown }>(),
    /** What happens to the next commits: the answer is lost, or waits. */
    commits: [] as ('lost' | Promise<void>)[],
    /** How the next updates end, although they are stored. */
    updates: [] as ('lost' | 'error' | undefined)[],
    /** Nothing reaches the server. */
    down: false,
  },
  ask: vi.fn(),
  charge: vi.fn(),
}))

vi.mock('@/lib/supabaseClient', () => {
  const recompute = (date: unknown) => {
    const on = (table: string) => db.tables[table]!.filter((row) => row.date === date)
    const sum = (rows: Row[], key: string) => rows.reduce((n, row) => n + Number(row[key]), 0)
    const [f, w] = [on('food_logs'), on('workout_logs')]
    db.tables.daily_stats = [
      ...db.tables.daily_stats!.filter((row) => row.date !== date),
      {
        user_id: 'user-1',
        date,
        total_calories: sum(f, 'calories'),
        total_protein: sum(f, 'protein'),
        total_carbs: sum(f, 'carbs'),
        total_fat: sum(f, 'fat'),
        calories_burned: sum(w, 'calories_burned'),
        workout_duration: sum(w, 'duration_minutes'),
      },
    ]
  }
  const rpc = async (name: string, p: Record<string, unknown>) => {
    if (db.down) throw new TypeError('Failed to fetch')
    if (name === 'recompute_daily_stats') {
      recompute(p.p_date)
      return { data: null, error: null }
    }
    const known = db.requests.get(p.p_request_id as string)
    if (known && known.hash !== p.p_request_hash) return { data: null, error: { message: 'other input' } }
    if (name === 'get_quick_log_result' || known) return { data: known?.result ?? null, error: null }
    const fate = db.commits.shift()
    if (fate instanceof Promise) await fate
    db.tables.food_logs!.push(...(p.p_food_rows as Row[]))
    db.tables.workout_logs!.push(...(p.p_workout_rows as Row[]))
    recompute(p.p_date)
    const result = { items: p.p_items }
    db.requests.set(p.p_request_id as string, { hash: p.p_request_hash, result })
    if (fate === 'lost') throw new TypeError('Failed to fetch')
    return { data: result, error: null }
  }
  const from = (table: string) => {
    let rows = db.tables[table] ?? []
    let change: Row | 'delete' | undefined
    const run = async () => {
      const found = rows.map((row) => ({
        ...row,
        workout_set_logs: db.tables.workout_set_logs!.filter((set) => set.workout_log_id === row.id),
      }))
      if (change === 'delete') db.tables[table] = db.tables[table]!.filter((row) => !rows.includes(row))
      else if (change) {
        for (const row of rows) Object.assign(row, change)
        const end = db.updates.shift()
        if (end === 'lost') throw new TypeError('Failed to fetch')
        if (end === 'error') return { data: null, error: { message: 'connection reset' } }
        return { data: rows.map((row) => ({ ...row })), error: null }
      }
      return { data: found, error: null }
    }
    const one = async () => ({ data: (await run()).data?.[0] ?? null, error: null })
    const keep = (test: (row: Row) => boolean) => ((rows = rows.filter(test)), builder)
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      update: (row: Row) => ((change = row), builder),
      delete: () => ((change = 'delete'), builder),
      eq: (column: string, value: unknown) => keep((row) => row[column] === value),
      gte: (column: string, value: string) => keep((row) => String(row[column]) >= value),
      lte: (column: string, value: string) => keep((row) => String(row[column]) <= value),
      single: one,
      maybeSingle: one,
      then: (done: (r: unknown) => unknown, failed: (e: unknown) => unknown) => run().then(done, failed),
    }
    return builder
  }
  return { supabase: { rpc, from } }
})
vi.mock('@/lib/auth/require-user', () => ({
  getUserIdOrNull: async () => 'user-1',
  authedUserId: async () => ({ ok: true, userId: 'user-1', isGuest: true }),
}))
vi.mock('@/lib/auth/guest-ai-credit', () => ({ chargeGuestAiCredit: charge, refundGuestAiCredit: vi.fn() }))
vi.mock('@/lib/ai/models/openai-compatible-client', () => ({ openai: { chat: { completions: { create: ask } } } }))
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
const label = (date: string) => formatDayLabel(date, 'en-US')
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const text = en.entryTime
const noon = (date: string) => zonedWallTime(date, 12).toISOString()
const midnight = zonedWallTime(today, 0).toISOString()

const foods = (date: string) => db.tables.food_logs!.filter((row) => row.date === date)
const total = (date: string) => db.tables.daily_stats!.find((row) => row.date === date)?.total_calories
const row = (name: string) => screen.queryByRole('button', { name: new RegExp(`^(Edit|Open) ${name}`) })
const bar = (date = yesterday) => screen.getByRole('textbox', { name: text.logTo(label(date)) })
const retryName = (time: string, sentence: string) => text.retryAria(text.retryAt(time), sentence)
const barTime = (date = yesterday) => screen.getByLabelText(text.timeOf(label(date)))

Element.prototype.hasPointerCapture ??= () => false

/** A chosen time is kept to the minute; within it, sentences stay in the order they came. */
const inMinute = (time: Date) => expect.stringContaining(time.toISOString().slice(0, 17))

async function openYesterday() {
  const initial = await getDashboardData()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MealPhotoProvider>
        <DashboardClient userId="user-1" userName="Sam" initialDashboardData={initial} />
      </MealPhotoProvider>
      <Toaster />
    </QueryClientProvider>
  )
  await waitFor(() => expect(client.isFetching()).toBe(0))
  const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 })
  await user.click(screen.getByText('Record tab'))
  expect(screen.queryByRole('textbox', { name: text.logTo(label(today)) })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
  await screen.findByRole('textbox', { name: text.logTo(label(yesterday)) })
  return { user, client, ...view }
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true
  act(() => toast({}).dismiss())
  db.requests.clear()
  db.commits = []
  db.updates = []
  db.down = false
  db.tables = {
    user_settings: [
      { user_id: 'user-1', target_calories: 2000, target_protein: 140, target_carbs: 180, target_fat: 60 },
    ],
    daily_stats: [{ user_id: 'user-1', date: today, total_calories: 600 }],
    food_logs: [
      {
        id: uuid(1),
        user_id: 'user-1',
        date: today,
        food_name: 'Rice bowl',
        calories: 600,
        protein: 40,
        carbs: 60,
        fat: 20,
        logged_at: midnight,
      },
    ],
    workout_logs: [
      {
        id: uuid(2),
        user_id: 'user-1',
        date: today,
        workout_name: 'Push day',
        sets: 1,
        duration_minutes: 30,
        calories_burned: 250,
        plan_id: null,
        day_id: null,
        session_revision: 7,
        logged_at: midnight,
      },
    ],
    workout_set_logs: [
      { workout_log_id: uuid(2), exercise_name: 'Bench Press', set_number: 1, weight_kg: 70, reps: 8 },
    ],
  }
  charge.mockReset().mockResolvedValue(null)
  ask.mockReset().mockResolvedValue({
    choices: [
      {
        message: {
          content: JSON.stringify({
            items: [
              { kind: 'food', food_name: 'burrito', calories: 700, protein: 30, carbs: 80, fat: 25 },
              { kind: 'workout', workout_name: 'Walk', duration_minutes: 20, calories_burned: 90 },
            ],
          }),
        },
      },
    ],
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  MotionGlobalConfig.skipAnimations = false
  vi.restoreAllMocks()
})

it('logs a sentence to the day on screen at the time shown, marks it, and undoes all of it', async () => {
  const { user, container } = await openYesterday()
  expect(barTime()).toHaveValue('12:00')
  await user.type(bar(), 'a burrito and a walk')
  expect(screen.getByText(text.goesTo(label(yesterday), '12 pm'))).toBeInTheDocument()
  fireEvent.change(barTime(), { target: { value: '19:30' } })
  await user.keyboard('{Enter}')

  await waitFor(() => expect(row('Burrito')).toBeInTheDocument())
  expect(row('Burrito')).toHaveTextContent('7:30 pm')
  expect(row('Walk')).toHaveTextContent('7:30 pm')
  expect(row('Burrito')!.querySelector('mark')).toHaveTextContent('700')
  expect(foods(yesterday)).toMatchObject([{ logged_at: inMinute(zonedWallTime(yesterday, 19, 30)) }])
  expect([total(yesterday), foods(today).length]).toEqual([700, 1])
  expect(ask).toHaveBeenCalledTimes(1)
  expect(charge).toHaveBeenCalledTimes(1)

  await user.click(screen.getByRole('button', { name: text.undoAria }))
  await waitFor(() => expect(row('Burrito')).not.toBeInTheDocument())
  await waitFor(() => expect(row('Walk')).not.toBeInTheDocument())
  expect(foods(yesterday)).toEqual([])
  expect(total(yesterday)).toBe(0)
  expect(container.querySelector('mark')).not.toBeInTheDocument()
})

it('keeps the log bar behind one button on a day with entries, until it is needed', async () => {
  db.tables.food_logs!.push({
    ...db.tables.food_logs![0]!,
    id: uuid(3),
    date: yesterday,
    food_name: 'Soup',
    logged_at: noon(yesterday),
  })
  const { user } = await openYesterday()
  const add = () => screen.queryByRole('button', { name: text.addTo(label(yesterday)) })
  await user.click(add()!)
  expect(bar()).toHaveFocus()
  expect(add()).not.toBeInTheDocument()

  // Another day starts closed, and this one stays open for what was typed.
  await user.type(bar(), 'a burrito')
  await user.click(screen.getByRole('button', { name: en.nutrition.nextDay }))
  await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
  expect(add()).not.toBeInTheDocument()
  expect(bar()).toHaveValue('a burrito')

  // Clearing the text does not take the bar away from under the finger.
  await user.clear(bar())
  expect(bar()).toHaveFocus()
  expect(add()).not.toBeInTheDocument()

  // A failure is never behind the button either.
  db.down = true
  await user.type(bar(), 'a burrito{Enter}')
  await screen.findByRole('alert')
  await user.clear(bar())
  await user.click(screen.getByRole('button', { name: en.nutrition.nextDay }))
  await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
  expect(screen.getByRole('alert')).toBeInTheDocument()
  expect(add()).not.toBeInTheDocument()
})

it('stores nothing twice when the answer is lost, also with another time', async () => {
  const { user } = await openYesterday()
  db.commits.push('lost')
  await user.type(bar(), 'a burrito{Enter}')
  const alert = await screen.findByRole('alert')
  expect(bar()).toHaveValue('a burrito')

  fireEvent.change(barTime(), { target: { value: '08:00' } })
  await user.click(within(alert.closest('section')!).getByRole('button', { name: en.logForm.quick.submit }))
  await screen.findByText(text.loggedBefore)
  expect(foods(yesterday)).toMatchObject([{ logged_at: inMinute(zonedWallTime(yesterday, 12)) }])
  await waitFor(() => expect(row('Burrito')).toHaveTextContent('12 pm'))
  expect(ask).toHaveBeenCalledTimes(1)
  expect(charge).toHaveBeenCalledTimes(1)
})

it('keeps a sentence on the day it was sent from when the user turns to another day', async () => {
  const { user } = await openYesterday()
  let answer = () => {}
  db.commits.push(new Promise((resolve) => (answer = resolve)))
  await user.type(bar(), 'a burrito{Enter}')
  await screen.findByText(text.logging(label(yesterday)))
  await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
  const before = addDays(yesterday, -1)
  expect(bar(before)).toHaveValue('')
  await act(async () => answer())
  await screen.findByText(text.logged(label(yesterday)))
  expect(foods(yesterday)).toHaveLength(1)
  expect(foods(before)).toHaveLength(0)
  expect(row('Burrito')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: en.nutrition.nextDay }))
  expect(row('Burrito')!.querySelector('mark')).toBeInTheDocument()

  // The whole sentence can still be undone there.
  await user.click(screen.getByRole('button', { name: text.undoAria }))
  await waitFor(() => expect(row('Walk')).not.toBeInTheDocument())
  expect(foods(yesterday)).toEqual([])
  expect(db.tables.workout_logs!.filter((log) => log.date === yesterday)).toEqual([])
})

it('keeps the line of a sentence that is still being read when the week is read again', async () => {
  const { user, client } = await openYesterday()
  let answer = () => {}
  db.commits.push(new Promise((resolve) => (answer = resolve)))
  await user.type(bar(), 'a burrito{Enter}')
  const readAgain = () =>
    act(async () => {
      await client.refetchQueries({ queryKey: ['nutrition', 'range'] })
      await new Promise((resolve) => setTimeout(resolve, 20)) // the page is drawn a moment later
    })
  const waiting = () => screen.queryByText(en.dashboard.overview.pending)
  await waitFor(() => expect(waiting()).toBeInTheDocument())
  await readAgain()
  expect(waiting()).toBeInTheDocument()

  // Its entry takes its place, also after another read.
  await act(async () => answer())
  await waitFor(() => expect(row('Burrito')).toBeInTheDocument())
  await readAgain()
  expect(row('Burrito')).toBeInTheDocument()
  expect(waiting()).not.toBeInTheDocument()
})

it('retries at the time the field shows, and not at one that is not real', async () => {
  const { user } = await openYesterday()
  db.down = true
  await user.type(bar(), 'a burrito{Enter}')
  const retry = await screen.findByRole('button', { name: retryName('12 pm', 'a burrito') })
  db.down = false
  fireEvent.change(barTime(), { target: { value: '' } })
  expect(retry).toBeDisabled()
  expect(retry).toHaveTextContent(/^Retry$/)
  fireEvent.change(barTime(), { target: { value: '19:30' } })
  expect(retry).toHaveTextContent(text.retryAt('7:30 pm'))
  expect(retry).toHaveAccessibleName(retryName('7:30 pm', 'a burrito'))
  await user.click(retry)
  await screen.findByText(text.logged(label(yesterday)))
  expect(foods(yesterday)).toMatchObject([{ logged_at: inMinute(zonedWallTime(yesterday, 19, 30)) }])
  expect(row('Burrito')).toHaveTextContent('7:30 pm')
})

it('says so when a later retry finds the first try stored with another time', async () => {
  const { user } = await openYesterday()
  db.commits.push('lost')
  await user.type(bar(), 'a burrito{Enter}')
  const retry = () => screen.findByRole('button', { name: /^Retry at .*“a burrito”/ })
  await retry()
  fireEvent.change(barTime(), { target: { value: '08:00' } })
  db.down = true
  await user.click(await retry())
  await retry()
  db.down = false
  await user.click(await retry())
  await screen.findByText(text.loggedBefore)
  expect(foods(yesterday)).toMatchObject([{ logged_at: inMinute(zonedWallTime(yesterday, 12)) }])
})

it('keeps a failed sentence until it is retried, whatever happens to the others', async () => {
  const { user } = await openYesterday()
  let failA = () => {}
  let storeB = () => {}
  db.commits.push(
    new Promise((_, reject) => (failA = () => reject(new TypeError('Failed to fetch')))),
    new Promise((resolve) => (storeB = resolve))
  )
  await user.type(bar(), 'sentence A{Enter}')
  await user.type(bar(), 'sentence B{Enter}')
  await waitFor(() => expect(db.commits).toEqual([]))
  await user.type(bar(), 'C')
  await act(async () => failA())
  const failedA = () => screen.queryAllByRole('alert').find((el) => el.textContent === `“sentence A”: ${text.lost}`)
  await waitFor(() => expect(failedA()).toBeDefined())
  await act(async () => storeB())
  await screen.findByText(text.logged(label(yesterday)))
  expect(failedA()).toBeInTheDocument()
  expect(bar()).toHaveValue('C')

  // Nor does sending something else take it away.
  await user.keyboard('{Enter}')
  await waitFor(() => expect(foods(yesterday)).toHaveLength(2))
  expect(failedA()).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: retryName('12 pm', 'sentence A') }))
  await waitFor(() => expect(foods(yesterday)).toHaveLength(3))
  expect(failedA()).toBeUndefined()
})

it('lets go of a failed sentence when it is dismissed', async () => {
  const { user } = await openYesterday()
  db.down = true
  await user.type(bar(), 'a burrito{Enter}')
  await user.click(await screen.findByRole('button', { name: text.dismissAria('a burrito') }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(bar()).toHaveValue('')
})

describe.each([
  { name: 'Rice bowl', table: 'food_logs', end: 'lost' as const },
  { name: 'Push day', table: 'workout_logs', end: 'lost' as const },
  { name: 'Rice bowl', table: 'food_logs', end: 'error' as const },
  { name: 'Push day', table: 'workout_logs', end: 'error' as const },
])('after a move of $name that was stored but answered with: $end', ({ name, table, end }) => {
  const stored = () => db.tables[table]!.find((log) => (log.food_name ?? log.workout_name) === name)
  const setWhen = (day: string, time: string) => {
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText(text.day), { target: { value: day } })
    fireEvent.change(dialog.getByLabelText(text.time), { target: { value: time } })
  }
  const button = (label: string) => within(screen.getByRole('dialog')).getByRole('button', { name: label })

  /** Moved to noon yesterday on the server, while the form is back on what it opened with. */
  async function loseMove() {
    const page = await openYesterday()
    await page.user.click(screen.getByText('Today tab'))
    await page.user.click(row(name)!)
    await screen.findByRole('dialog')
    db.updates.push(end)
    setWhen(yesterday, '12:30')
    await page.user.click(button(en.logForm.edit.save))
    await waitFor(() => expect(button(en.logForm.edit.save)).toBeEnabled())
    expect(stored()).toMatchObject({ date: yesterday })
    setWhen(today, '00:00')
    return page
  }

  it('puts it back when the old day and time are saved again', async () => {
    const { user, client } = await loseMove()
    await user.click(button(en.logForm.edit.save))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(stored()).toMatchObject({ date: today, logged_at: midnight })
    const kcal = table === 'food_logs' ? { total_calories: 600 } : { calories_burned: 250 }
    const none = table === 'food_logs' ? { total_calories: 0 } : { calories_burned: 0 }
    expect(db.tables.daily_stats!.find((day) => day.date === today)).toMatchObject(kcal)
    expect(db.tables.daily_stats!.find((day) => day.date === yesterday)).toMatchObject(none)
    expect(row(name)).toBeInTheDocument()
  })

  it('reads the day it was sent to when the form is closed', async () => {
    const { user } = await loseMove()
    await user.click(button(en.common.cancel))
    await waitFor(() => expect(row(name)).not.toBeInTheDocument())
    await user.click(screen.getByText('Record tab'))
    await waitFor(() => expect(row(name)).toHaveTextContent('12:30 pm'))
  })
})

it('treats the same words for another day as another entry after a failure', async () => {
  const { user } = await openYesterday()
  db.commits.push('lost')
  await user.type(bar(), 'a burrito{Enter}')
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: en.nutrition.prevDay }))
  const before = addDays(yesterday, -1)
  await user.type(bar(before), 'a burrito{Enter}')
  await screen.findByText(text.logged(label(before)))
  expect([foods(before).length, foods(yesterday).length]).toEqual([1, 1])
})

it('moves a food and a trained workout from Today to an earlier day, with its sets', async () => {
  const { user, client } = await openYesterday()
  await user.click(screen.getByText('Today tab'))
  const editDay = async (name: string) => {
    await user.click(row(name)!)
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText(text.day), { target: { value: addDays(today, 1) } })
    expect(dialog.getByRole('alert')).toHaveTextContent(en.errors.LOG_TIME_FUTURE!)
    expect(dialog.getByRole('button', { name: en.logForm.edit.save })).toBeDisabled()
    fireEvent.change(dialog.getByLabelText(text.day), { target: { value: yesterday } })
    fireEvent.change(dialog.getByLabelText(text.time), { target: { value: '12:30' } })
    await user.click(dialog.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(row(name)).not.toBeInTheDocument())
  }
  await editDay('Rice bowl')
  await screen.findByText(text.movedTo(label(yesterday)))
  await editDay('Push day')
  await waitFor(() => expect(client.isFetching()).toBe(0))

  // Today's chart comes first, then Record's, which still shows yesterday.
  expect(screen.getAllByTestId('calories-eaten').map((el) => el.textContent)).toEqual(['0 eaten', '600 eaten'])
  expect([total(today), total(yesterday)]).toEqual([0, 600])
  expect(db.tables.workout_logs).toMatchObject([
    { id: uuid(2), date: yesterday, logged_at: zonedWallTime(yesterday, 12, 30).toISOString(), session_revision: 7 },
  ])
  await user.click(screen.getByText('Record tab'))
  expect(row('Rice bowl')).toHaveTextContent('12:30 pm')
  await user.click(row('Push day')!)
  expect(await screen.findByText('Bench Press')).toBeInTheDocument()
})

describe('a sentence about the day before, logged on Today', () => {
  const past = en.dashboard.pastDay
  const eaten = () => screen.getAllByTestId('calories-eaten')[0]!.textContent
  const button = (name: string) => screen.getByRole('button', { name })
  const stored = (name: string) =>
    [...db.tables.food_logs!, ...db.tables.workout_logs!].find((r) => (r.food_name ?? r.workout_name) === name)

  async function logOnToday(sentence: string) {
    const opened = await openYesterday()
    await opened.user.click(screen.getByText('Today tab'))
    await opened.user.type(screen.getByLabelText(en.logForm.quick.homeTitle), `${sentence}{Enter}`)
    await screen.findByRole('region', { name: en.dashboard.result.title })
    return opened
  }

  it('moves nothing by itself, then all of it in one tap, and back with Undo', async () => {
    const { user, client } = await logOnToday('last night I had a burrito and a walk')
    expect([total(today), total(yesterday)]).toEqual([1300, undefined])
    expect(screen.getByText(past.ask(label(yesterday)))).toBeInTheDocument()

    const typedAt = stored('Burrito')!.logged_at
    const apart = () =>
      Date.parse(stored('Walk')!.logged_at as string) - Date.parse(stored('Burrito')!.logged_at as string)
    await user.click(button(past.moveAll))
    await screen.findByText(text.movedTo(label(yesterday)))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect([total(today), total(yesterday)]).toEqual([600, 700])
    expect(eaten()).toBe('600 eaten')
    const evening = { date: yesterday, logged_at: inMinute(zonedWallTime(yesterday, 19)) }
    expect(stored('Burrito')).toMatchObject(evening)
    expect(stored('Walk')).toMatchObject(evening)
    // In the order they were typed.
    expect(apart()).toBe(1)
    // Still an unchecked estimate, now in Record's yesterday.
    await user.click(screen.getByText('Record tab'))
    expect(row('Burrito')).toHaveTextContent('7 pm')
    expect(row('Burrito')!.querySelector('mark')).toHaveTextContent('700')
    await user.click(screen.getByText('Today tab'))

    await user.click(button(en.dashboard.result.undo))
    await screen.findByText(past.movedBack)
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect([total(today), total(yesterday)]).toEqual([1300, 0])
    expect(eaten()).toBe('1,300 eaten')
    expect(stored('Walk')).toMatchObject({ date: today })
    expect([stored('Burrito')!.logged_at, apart()]).toEqual([typedAt, 1])

    // The result is back, and its own Undo still deletes everything.
    await user.click(
      within(screen.getByRole('region', { name: en.dashboard.result.title })).getByRole('button', {
        name: en.dashboard.result.undo,
      })
    )
    await waitFor(() => expect(eaten()).toBe('600 eaten'))
    expect([total(today), total(yesterday), foods(yesterday).length]).toEqual([600, 0, 0])
  })

  it('moves only the entry that is tapped when the sentence is about both days', async () => {
    const { user, client } = await logOnToday('a burrito last night and a walk this morning')
    expect(screen.queryByRole('button', { name: past.moveAll })).not.toBeInTheDocument()
    await user.click(button(past.moveOne('Burrito')))
    await screen.findByText(text.movedTo(label(yesterday)))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect([total(today), total(yesterday)]).toEqual([600, 700])
    expect(stored('Walk')).toMatchObject({ date: today })
    expect(screen.getByRole('region', { name: en.dashboard.result.title })).toHaveTextContent('Walk')
  })

  it('moves the amount chosen a moment before', async () => {
    const { user, client } = await logOnToday('a burrito and a walk yesterday')
    await user.click(button(en.amounts.portions[2]!))
    await user.click(button(past.moveAll))
    await screen.findByText(text.movedTo(label(yesterday)))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(stored('Burrito')).toMatchObject({ date: yesterday, calories: 1400 })
    expect([total(today), total(yesterday)]).toEqual([600, 1400])
  })

  it('asks once more for a lost answer, says when part of it failed, and undoes the rest', async () => {
    const { user, client } = await logOnToday('last night a burrito and a walk')
    // The burrito's first answer is lost; the walk is refused.
    db.updates = ['lost', undefined, 'error']
    await user.click(button(past.moveAll))
    await screen.findByText(past.moveFailed)
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(stored('Burrito')).toMatchObject({ date: yesterday })
    expect(total(yesterday)).toBe(700)
    expect(eaten()).toBe('600 eaten')

    await user.click(screen.getAllByRole('button', { name: en.dashboard.result.undo }).at(-1)!)
    await screen.findByText(past.movedBack)
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect([total(today), total(yesterday), eaten()]).toEqual([1300, 0, '1,300 eaten'])
  })

  it('offers the evening that just ended when it is just after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: zonedWallTime(today, 0, 20) })
    try {
      const { user } = await logOnToday('last night I had a burrito and a walk')
      expect(stored('Burrito')).toMatchObject({ date: today })
      await user.click(button(past.moveAll))
      await screen.findByText(text.movedTo(label(yesterday)))
      expect(stored('Burrito')).toMatchObject({
        date: yesterday,
        logged_at: zonedWallTime(yesterday, 19).toISOString(),
      })
      await user.click(button(en.dashboard.result.undo))
      await screen.findByText(past.movedBack)
      expect(stored('Burrito')).toMatchObject({ date: today, logged_at: zonedWallTime(today, 0, 20).toISOString() })
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers nothing for leftovers eaten today', async () => {
    await logOnToday('leftover burrito from last night and a walk')
    expect(screen.queryByText(past.ask(label(yesterday)))).not.toBeInTheDocument()
    expect(screen.queryByText(past.askWhich(label(yesterday)))).not.toBeInTheDocument()
  })
})

describe('a meal stored with its foods', () => {
  const page = en.dashboard.mealPage
  const photo = en.dashboard.photoResult
  const food = (name: string, calories: number, portion = 1) => ({
    name,
    calories,
    protein: 10,
    carbs: 20,
    fat: 5,
    portion,
  })
  const BREAKFAST = {
    name: 'Eggs and beans',
    portion: 1,
    foods: [food('Eggs', 200), food('Beans', 100), food('Tea', 40)],
  }
  const dialog = () => {
    const found = screen.getAllByRole('dialog').find((one) => one.hasAttribute('data-meal-page'))
    return within(found!)
  }
  const shown = () => dialog().getByTestId('meal-total').textContent
  const stored = () => db.tables.food_logs!.find((log) => log.id === uuid(4))!
  const button = (name: string | RegExp) => dialog().getByRole('button', { name })
  /** The numbers of the row and of its foods are the same after every step. */
  const expectSame = () => {
    const meal = stored().meal as typeof BREAKFAST
    const sum = meal.foods.reduce((n, { calories, portion }) => n + Math.round(calories * portion * meal.portion), 0)
    expect(sum).toBe(stored().calories)
  }

  const openMeal = async (user: ReturnType<typeof userEvent.setup>, name = 'Eggs') => {
    await user.click(row(name)!)
    await waitFor(() => expect(shown()).toBeTruthy())
  }
  const start = async (change = {}, date = yesterday) => {
    db.tables.food_logs!.push({
      id: uuid(4),
      user_id: 'user-1',
      date,
      food_name: 'Eggs and beans',
      calories: 340,
      protein: 30,
      carbs: 60,
      fat: 15,
      logged_at: noon(yesterday),
      meal: BREAKFAST,
      ...change,
    })
    return openYesterday()
  }

  it('opens from Record: a food is left out, put back, halved, and Undo takes it all back', async () => {
    const { user } = await start()
    await openMeal(user)
    expect(shown()).toBe('340 kcal')
    expect(dialog().queryByRole('img')).not.toBeInTheDocument()
    expect(dialog().queryByText(page.tell.open)).not.toBeInTheDocument()
    expect(dialog().getByText(page.onDay(label(yesterday), '12 pm'))).toBeInTheDocument()
    expect(dialog().queryByRole('button', { name: page.undoAria })).not.toBeInTheDocument()

    await user.click(button(photo.removeAria('Beans')))
    expect(shown()).toBe('240 kcal')
    await waitFor(() => expect(total(yesterday)).toBe(240))
    expect(stored()).toMatchObject({ food_name: 'Eggs, Tea', calories: 240 })
    expectSame()

    // Closed and opened again, it can still be put back, and the name comes back with it.
    await user.click(button(/^Done/))
    await openMeal(user)
    await user.click(button(photo.putBackAria('Beans')))
    await waitFor(() => expect(stored()).toMatchObject({ food_name: 'Eggs and beans', calories: 340, meal: BREAKFAST }))

    await user.click(within(button(/^Half/).closest('section')!).getByRole('button', { name: /^Half/ }))
    await waitFor(() => expect(total(yesterday)).toBe(170))
    expectSame()
    await user.click(button(page.undoAria))
    // As it was when this page opened: without the beans.
    await waitFor(() => expect(stored()).toMatchObject({ food_name: 'Eggs, Tea', calories: 240 }))
    expect(shown()).toBe('240 kcal')
    expect(dialog().queryByRole('button', { name: page.undoAria })).not.toBeInTheDocument()
    expectSame()

    // Today was never touched.
    expect(total(today)).toBe(600)
    await user.click(button(/^Done/))
    await user.click(screen.getByText('Today tab'))
    expect(row('Eggs')).not.toBeInTheDocument()
  })

  it('shares numbers typed by hand out over the foods, also after a reload', async () => {
    const { user, unmount } = await start()
    await openMeal(user)
    await user.click(button(en.amounts.editNumbers))
    const calories = await screen.findByLabelText(en.logForm.edit.calories)
    await user.clear(calories)
    await user.type(calories, '680')
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(shown()).toBe('680 kcal'))
    expect(button(/^Eggs/)).toHaveTextContent('400')
    expect(total(yesterday)).toBe(680)

    unmount()
    const again = await openYesterday()
    await openMeal(again.user)
    expect(shown()).toBe('680 kcal')
    expect(button(/^Eggs/)).toHaveTextContent('400')
    await again.user.click(button(photo.removeAria('Tea')))
    await waitFor(() => expect(total(yesterday)).toBe(600))
    expectSame()
  })

  it('goes back to the last stored values when a change fails, and says so in the page', async () => {
    const { user } = await start()
    await openMeal(user)
    db.updates.push('error')
    vi.spyOn(db.updates, 'shift').mockImplementationOnce(() => {
      Object.assign(stored(), {
        food_name: 'Eggs and beans',
        calories: 340,
        protein: 30,
        carbs: 60,
        fat: 15,
        meal: BREAKFAST,
      })
      db.updates.length = 0
      return 'error'
    })
    await user.click(button(photo.removeAria('Beans')))
    expect(await dialog().findByRole('alert')).toHaveTextContent(photo.saveFailed)
    expect(shown()).toBe('340 kcal')
    await user.click(button(/^Done/))
    expect(row('Eggs and beans')).toHaveTextContent('340')
  })

  it('takes its foods along to another day, and closes', async () => {
    const { user } = await start()
    await openMeal(user)
    await user.click(button(page.changeTimeAria))
    fireEvent.change(await screen.findByLabelText(text.day), { target: { value: today } })
    fireEvent.change(screen.getByLabelText(text.time), { target: { value: '00:00' } })
    await user.click(screen.getByRole('button', { name: en.logForm.edit.save }))
    await waitFor(() => expect(stored()).toMatchObject({ date: today, meal: BREAKFAST }))
    expect([total(yesterday), total(today)]).toEqual([0, 940])
    await waitFor(() => expect(document.querySelector('[data-meal-page]')).not.toBeInTheDocument())
    await user.click(screen.getByText('Today tab'))
    await openMeal(user)
    expect(button(/^Beans/)).toHaveTextContent('100')
    expect(shown()).toBe('340 kcal')
  })

  it('opens from Today as well, and changes the total there', async () => {
    const { user } = await start({ logged_at: midnight }, today)
    await user.click(screen.getByText('Today tab'))
    await openMeal(user)
    expect(dialog().getByText(page.today('12 am'))).toBeInTheDocument()
    await user.click(button(photo.removeAria('Beans')))
    await waitFor(() => expect(total(today)).toBe(840))
    expect(screen.getAllByTestId('calories-eaten')[0]).toHaveTextContent('840')
    expectSame()
  })

  it.each([null, undefined])('keeps the present editor for an entry without (%s)', async (meal) => {
    const { user } = await start({ meal })
    await user.click(row('Eggs')!)
    expect(await screen.findByRole('dialog', { name: en.logForm.edit.dietTitle })).toBeInTheDocument()
    expect(document.querySelector('[data-meal-page]')).not.toBeInTheDocument()
  })
})
