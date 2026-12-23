// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

/** One row behind the real client, answering as the database's HTTP API does. */
const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  /** Runs once after a read, as another save that gets in between. */
  between: [] as (() => void)[],
  writes: 0,
  readFails: false,
}))

const fetchRow = async (input: RequestInfo | URL, init?: RequestInit) => {
  const { searchParams } = new URL(String(input))
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  if (!init?.method || init.method === 'GET') {
    if (db.readFails) return answer({ message: 'timeout' }, 500)
    const read = answer(db.row ? [db.row] : [])
    db.between.shift()?.()
    return read
  }
  db.writes++
  const values = JSON.parse(String(init.body)) as Row
  if (init.method === 'POST') {
    if (db.row) return answer({ code: '23505', message: 'duplicate key' }, 409)
    db.row = values
    return new Response(null, { status: 201 })
  }
  // Before 14.4 PostgREST applies an `or` filter to the returned columns as well.
  const returned = searchParams.get('select')?.split(',') ?? []
  const either = searchParams.get('or')?.matchAll(/[(,](\w+)\./g) ?? []
  if ([...either].some(([, column]) => !returned.includes(column!))) {
    return answer({ code: '42703', message: 'column does not exist' }, 400)
  }
  const stored = db.row?.preferences ?? null
  const matches =
    stored === null
      ? searchParams.get('preferences') === 'is.null'
      : searchParams.get('preferences') === `eq.${JSON.stringify(stored)}`
  if (!db.row || !matches) return answer([])
  Object.assign(db.row, values)
  return answer([{ user_id: 'user-1' }])
}

vi.mock('@/lib/supabaseClient', () => ({
  supabase: createClient('http://database.test', 'key', {
    global: { fetch: (...call) => fetchRow(...call) },
  }),
}))

vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1' }),
}))

import { updateDietPlan, updateUnits, updateUserSettings } from '@/app/actions/settings'
import { preferencesColumn, writeSettings } from '../goal-store'

const setGoal = () =>
  writeSettings('user-1', (row) => ({ values: preferencesColumn(row, { goal: 'lose' }) }))
const otherSave = (preferences: unknown) => () => {
  db.row = { user_id: 'user-1', preferences }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.row = { user_id: 'user-1', preferences: null }
  db.between = []
  db.writes = 0
  db.readFails = false
})

it.each([null, {}, { units: 'lb', note: 'a,b (c) "d" & é' }])(
  'writes over the preferences it read: %j',
  async (stored) => {
    db.row!.preferences = stored
    expect(await setGoal()).toEqual({ success: true })
    expect(db.row!.preferences).toEqual({ ...stored, goal: 'lose' })
    expect(db.writes).toBe(1)
  }
)

it.each([
  ['nothing', null],
  ['something', { units: 'kg' }],
])('keeps what another save added to %s in between', async (_what, stored) => {
  db.row!.preferences = stored
  db.between = [otherSave({ units: 'lb', customTargets: true })]
  expect(await setGoal()).toEqual({ success: true })
  expect(db.row!.preferences).toEqual({ units: 'lb', customTargets: true, goal: 'lose' })
})

it('gives up after the second conflict without writing', async () => {
  db.between = [otherSave({ n: 1 }), otherSave({ n: 2 })]
  expect(await setGoal()).toEqual({ success: false, error: 'SAVE_FAILED' })
  expect(db.row!.preferences).toEqual({ n: 2 })
  expect(db.writes).toBe(2)
})

it('checks again against the fresh row', async () => {
  db.between = [otherSave({ goal: 'gain' })]
  const result = await writeSettings('user-1', (row) =>
    row?.preferences ? { error: 'TARGETS_OUTDATED' } : { values: { target_calories: 2000 } }
  )
  expect(result).toEqual({ success: false, error: 'TARGETS_OUTDATED' })
  expect(db.row).toEqual({ user_id: 'user-1', preferences: { goal: 'gain' } })
})

it('stores a first row only when asked to, and updates one that appeared meanwhile', async () => {
  db.row = null
  expect((await setGoal()).success).toBe(false)
  expect(db.writes).toBe(0)

  const create = () =>
    writeSettings('user-1', (row) => ({ values: preferencesColumn(row, { goal: 'lose' }) }), {
      create: true,
    })
  db.between = [otherSave({ units: 'lb' })]
  expect(await create()).toEqual({ success: true })
  expect(db.row).toEqual({ user_id: 'user-1', preferences: { units: 'lb', goal: 'lose' } })

  db.row = null
  expect(await create()).toEqual({ success: true })
  expect(db.row).toEqual({ user_id: 'user-1', preferences: { goal: 'lose' } })
})

it('writes nothing when the read fails', async () => {
  db.readFails = true
  expect(await setGoal()).toEqual({ success: false, error: 'SAVE_FAILED' })
  expect(db.writes).toBe(0)
})

const profile = { gender: 'male', age: 30, height: 180, weight: 80, activityLevel: 'moderate' } as const
const targets = { calories: 1900, protein: 140, carbs: 180, fat: 60 }

it.each([
  ['the units first', () => [updateUnits({ bodyUnits: 'imperial' }), updateDietPlan(targets)]],
  ['the targets first', () => [updateDietPlan(targets), updateUnits({ bodyUnits: 'imperial' })]],
])('keeps the goal, typed targets and units when two saves run at once, %s', async (_order, saves) => {
  db.row!.preferences = { goal: 'maintain', gymUnit: 'kg' }
  expect(await Promise.all(saves())).toEqual([{ success: true }, { success: true }])
  expect(db.row!.preferences).toEqual({
    goal: 'maintain',
    gymUnit: 'kg',
    customTargets: true,
    bodyUnits: 'imperial',
  })
  expect(db.row!.target_calories).toBe(1900)
})

it('keeps a goal and a unit switch saved at once', async () => {
  db.row!.preferences = { customTargets: true }
  const saves = [updateUserSettings({ ...profile, goal: 'gain' }), updateUnits({ gymUnit: 'lb' })]
  expect(await Promise.all(saves)).toEqual([{ success: true }, { success: true }])
  expect(db.row).toMatchObject({
    weight: 80,
    preferences: { goal: 'gain', customTargets: true, gymUnit: 'lb' },
  })
})
