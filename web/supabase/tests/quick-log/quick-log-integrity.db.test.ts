/**
 * Does Quick Log save each item exactly once, and keep the daily totals right,
 * when a request is retried, duplicated or partly fails?
 *
 * Runs the real `quickLog` server action against a real PostgreSQL 17 with the
 * production Quick Log functions (`commit_quick_log`, `get_quick_log_result`,
 * `recompute_daily_stats`) applied verbatim. Stubbed: sign-in, the Gemini
 * reply (deterministic segments and nutrition),
 * and the PostgREST hop — `supabase.rpc` is replaced by an adapter that makes
 * the same named-argument call in its own transaction as `service_role`, as
 * PostgREST does for each request. Rows and daily totals are then read
 * directly from the tables.
 *
 * Run with `npm run test:db`.
 */

import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  completion: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('@/lib/ai/models/openai-compatible-client', () => ({
  openai: { chat: { completions: { create: mocks.completion } } },
}))
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: '11111111-2222-4333-8444-555555555555' }),
}))

import { quickLog } from '@/app/actions/quickLog'
import { getTodayDate } from '@/lib/utils/date'

const USER = '11111111-2222-4333-8444-555555555555'
const TEXT = 'I ate two eggs and a bowl of rice, then ran three miles.'
const NUTRITION = {
  'two eggs': { calories: 143, protein: 13, carbs: 1, fat: 10 },
  'a bowl of rice': { calories: 205, protein: 4, carbs: 45, fat: 0 },
}
const EGGS = { kind: 'food', food_name: 'two eggs', ...NUTRITION['two eggs'] }
const RICE = { kind: 'food', food_name: 'a bowl of rice', ...NUTRITION['a bowl of rice'] }
const RUN = {
  kind: 'workout',
  workout_name: 'Running',
  sets: null,
  duration_minutes: 30,
  calories_burned: 330,
}
const SEGMENTS = [EGGS, RICE, RUN]
// An entry already logged earlier the same day: totals must add to it.
const EARLIER = { calories: 300, protein: 10, carbs: 54, fat: 5 }

let pool: pg.Pool
let today: string
const signatures = new Map<string, Map<string, string>>()

/** supabase.rpc → one transaction per call, as service_role, named arguments. */
async function rpcViaPostgres(fn: string, params: Record<string, unknown>) {
  const client = await pool.connect()
  try {
    let sig = signatures.get(fn)
    if (!sig) {
      const { rows } = await client.query(
        `select pg_get_function_identity_arguments(p.oid) as args
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn]
      )
      sig = new Map<string, string>(
        rows[0].args.split(', ').map((a: string) => {
          const space = a.indexOf(' ')
          return [a.slice(0, space), a.slice(space + 1)] as [string, string]
        })
      )
      signatures.set(fn, sig)
    }
    const names = Object.keys(params)
    const sql = `select public.${fn}(${names.map((n, i) => `${n} := $${i + 1}::${sig!.get(n)}`).join(', ')}) as result`
    const values = names.map((n) =>
      sig!.get(n) === 'jsonb' ? JSON.stringify(params[n]) : params[n]
    )
    await client.query('begin')
    await client.query('set local role service_role')
    const { rows } = await client.query(sql, values)
    await client.query('commit')
    return { data: rows[0].result, error: null }
  } catch (error) {
    await client.query('rollback').catch(() => {})
    const e = error as { message: string; code?: string }
    return { data: null, error: { message: e.message, code: e.code } }
  } finally {
    client.release()
  }
}

function splitReturns(segments: unknown[]) {
  mocks.completion.mockResolvedValue({
    model: 'stub-split',
    choices: [{ message: { content: JSON.stringify({ items: segments }) } }],
  })
}

/** What is stored for the test user today, read straight from the tables. */
async function stored() {
  const q = async (sql: string) => (await pool.query(sql, [USER, today])).rows
  const food = await q(
    `select id, food_name, calories from public.food_logs where user_id = $1 and date = $2 order by food_name collate "C"`
  )
  const workouts = await q(
    `select id, workout_name, duration_minutes, calories_burned from public.workout_logs where user_id = $1 and date = $2`
  )
  const [totals] = await q(
    `select total_calories, total_protein, total_carbs, total_fat, calories_burned, workout_duration
       from public.daily_stats where user_id = $1::text and date = $2`
  )
  const requests = (
    await pool.query(
      `select request_id, result is not null as committed from public.quick_log_requests where user_id = $1`,
      [USER]
    )
  ).rows
  return { food, workouts, totals, requests }
}

const expectedTotals = (foods: (typeof EARLIER)[], burned: number, duration: number) => ({
  total_calories: foods.reduce((a, f) => a + f.calories, 0),
  total_protein: foods.reduce((a, f) => a + f.protein, 0),
  total_carbs: foods.reduce((a, f) => a + f.carbs, 0),
  total_fat: foods.reduce((a, f) => a + f.fat, 0),
  calories_burned: burned,
  workout_duration: duration,
})
const AFTER_ONE_ENTRY = expectedTotals(
  [EARLIER, NUTRITION['two eggs'], NUTRITION['a bowl of rice']],
  330,
  30
)
const BEFORE_ENTRY = expectedTotals([EARLIER], 0, 0)

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: inject('quickLogDbUrl'), max: 12 })
  today = getTodayDate()
  await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [USER])
})

afterAll(async () => {
  await pool?.end()
})

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.rpc.mockImplementation(rpcViaPostgres)
  splitReturns(SEGMENTS)
  for (const table of ['food_logs', 'workout_logs', 'quick_log_requests']) {
    await pool.query(`delete from public.${table} where user_id = $1`, [USER])
  }
  await pool.query(`delete from public.daily_stats where user_id = $1::text`, [USER])
  await pool.query(
    `insert into public.food_logs (user_id, date, food_name, calories, protein, carbs, fat)
     values ($1, $2, 'earlier oatmeal', $3, $4, $5, $6)`,
    [USER, today, EARLIER.calories, EARLIER.protein, EARLIER.carbs, EARLIER.fat]
  )
  await pool.query(`select public.recompute_daily_stats($1::uuid, $2::date)`, [USER, today])
})

describe('retry with the same request id after the committed response was lost', () => {
  it('returns the original items without parsing again and stores nothing new', async () => {
    const requestId = crypto.randomUUID()
    const first = await quickLog(TEXT, requestId)
    expect(first.success).toBe(true)
    const afterFirst = await stored()
    expect(afterFirst.food).toHaveLength(3) // earlier oatmeal + eggs + rice
    expect(afterFirst.workouts).toHaveLength(1)
    expect(afterFirst.totals).toEqual(AFTER_ONE_ENTRY)

    // The response never reached the browser; the user taps Retry. Gemini
    // is down by now, which must not matter.
    mocks.completion.mockReset().mockRejectedValue(Object.assign(new Error('503'), { status: 503 }))
    const retry = await quickLog(TEXT, requestId)

    expect(retry).toEqual({ success: true, items: first.success && first.items })
    expect(mocks.completion).not.toHaveBeenCalled()
    expect(await stored()).toEqual(afterFirst)
    expect(afterFirst.requests).toEqual([{ request_id: requestId, committed: true }])
  })
})

describe('an entry for an earlier day', () => {
  const day = '2026-03-08'
  const onDay = async () => {
    const food = await pool.query(
      `select logged_at from public.food_logs where user_id = $1 and date = $2`,
      [USER, day]
    )
    const totals = await pool.query(
      `select total_calories, calories_burned from public.daily_stats where user_id = $1::text and date = $2`,
      [USER, day]
    )
    return { times: food.rows.map((row) => row.logged_at.toISOString()), totals: totals.rows }
  }

  it('goes to that day only, once, also when the answer was lost and the time changed', async () => {
    const requestId = crypto.randomUUID()
    const before = await stored()
    const first = await quickLog(TEXT, requestId, { date: day, time: '19:45' })
    expect(first).toMatchObject({ success: true, stamp: { date: day } })
    const saved = {
      times: Array(2).fill(expect.stringContaining('2026-03-09T00:45:')),
      totals: [{ total_calories: 348, calories_burned: 330 }],
    }
    expect(await onDay()).toEqual(saved)

    const retry = await quickLog(TEXT, requestId, { date: day, time: '08:00' })
    expect(retry).toEqual({ success: true, items: first.success && first.items })
    expect(mocks.completion).toHaveBeenCalledTimes(1)
    expect(await onDay()).toEqual(saved)

    // The id cannot be used for another day, and today never changed.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await quickLog(TEXT, requestId, { date: '2026-03-07', time: '08:00' })).toMatchObject({
      success: false,
    })
    expect({ ...(await stored()), requests: [] }).toEqual({ ...before, requests: [] })
  })
})

describe('two concurrent submissions with the same request id', () => {
  it('saves one copy when both reach the database together (overlap forced with a lock)', async () => {
    const requestId = crypto.randomUUID()
    // Hold the per-user/day lock that recompute_daily_stats takes, so the first
    // commit stops inside its transaction and the second has to wait on it.
    const holder = await pool.connect()
    await holder.query('begin')
    await holder.query(
      `select pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::date::text, 0))`,
      [USER, today]
    )

    const both = Promise.all([quickLog(TEXT, requestId), quickLog(TEXT, requestId)])

    // Wait until both commit_quick_log calls are blocked in the database.
    let waiting: { wait_event_type: string; wait_event: string }[] = []
    for (let i = 0; i < 200 && waiting.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 50))
      waiting = (
        await pool.query(
          `select wait_event_type, wait_event from pg_stat_activity
            where state = 'active' and wait_event_type = 'Lock' and query like '%commit_quick_log%'`
        )
      ).rows
    }
    await holder.query('commit')
    holder.release()
    const [a, b] = await both

    // One waited on the advisory lock (inside the first transaction), the
    // other on that transaction's uncommitted request row.
    expect(waiting.map((w) => w.wait_event).sort()).toEqual(['advisory', 'transactionid'])
    expect(a.success && b.success).toBe(true)
    expect(b.success && b.items).toEqual(a.success && a.items)
    const s = await stored()
    expect(s.food).toHaveLength(3)
    expect(s.workouts).toHaveLength(1)
    expect(s.totals).toEqual(AFTER_ONE_ENTRY)
    expect(s.requests).toEqual([{ request_id: requestId, committed: true }])
    // Both copies were parsed before the database deduplicated them.
    expect(mocks.completion).toHaveBeenCalledTimes(2)
  })

  it('saves one copy in each of 25 unforced rounds of 3 simultaneous submissions', async () => {
    const duplicates: number[] = []
    for (let round = 0; round < 25; round++) {
      await pool.query(
        `delete from public.food_logs where user_id = $1 and food_name <> 'earlier oatmeal'`,
        [USER]
      )
      await pool.query(`delete from public.workout_logs where user_id = $1`, [USER])
      await pool.query(`delete from public.quick_log_requests where user_id = $1`, [USER])
      await pool.query(`select public.recompute_daily_stats($1::uuid, $2::date)`, [USER, today])
      const requestId = crypto.randomUUID()
      const results = await Promise.all([1, 2, 3].map(() => quickLog(TEXT, requestId)))
      expect(results.every((r) => r.success)).toBe(true)
      expect(new Set(results.map((r) => JSON.stringify(r.success && r.items))).size).toBe(1)
      const s = await stored()
      if (s.food.length !== 3 || s.workouts.length !== 1) duplicates.push(round)
      expect(s.totals).toEqual(AFTER_ONE_ENTRY)
    }
    expect(duplicates).toEqual([])
  })
})

describe('a parse failing in a mixed entry', () => {
  it.each([
    [
      'Gemini is unavailable',
      'AI_UNAVAILABLE',
      () => mocks.completion.mockRejectedValue(Object.assign(new Error('503'), { status: 503 })),
    ],
    [
      'Gemini gave no nutrition for one food',
      'AI_PARSE_FAILED',
      () => splitReturns([EGGS, { kind: 'food', food_name: 'a bowl of rice' }, RUN]),
    ],
    [
      'Gemini gave invalid nutrition for one food',
      'AI_PARSE_FAILED',
      () => splitReturns([EGGS, { ...RICE, calories: -5 }, RUN]),
    ],
  ])('saves nothing when %s, then saves every item once on retry', async (_label, error, fail) => {
    const requestId = crypto.randomUUID()
    fail()
    expect(await quickLog(TEXT, requestId)).toEqual({ success: false, error })
    const afterFailure = await stored()
    expect(afterFailure.food.map((f) => f.food_name)).toEqual(['earlier oatmeal']) // not even the eggs
    expect(afterFailure.workouts).toEqual([]) // the run is not saved either
    expect(afterFailure.totals).toEqual(BEFORE_ENTRY)
    expect(afterFailure.requests).toEqual([])

    // Gemini recovers; the user taps Retry (same request id).
    splitReturns(SEGMENTS)
    const retry = await quickLog(TEXT, requestId)
    expect(retry.success).toBe(true)
    const afterRetry = await stored()
    expect(afterRetry.food.map((f) => f.food_name)).toEqual([
      'Bowl of rice',
      'Two eggs',
      'earlier oatmeal',
    ])
    expect(afterRetry.workouts).toHaveLength(1)
    expect(afterRetry.totals).toEqual(AFTER_ONE_ENTRY)
    expect(afterRetry.requests).toEqual([{ request_id: requestId, committed: true }])
  })
})

describe('outside the guarantee: the same text under a new request id', () => {
  it('saves a second copy (a double-tapped chip or an edited retry gets a new id)', async () => {
    expect((await quickLog(TEXT, crypto.randomUUID())).success).toBe(true)
    expect((await quickLog(TEXT, crypto.randomUUID())).success).toBe(true)
    const s = await stored()
    expect(s.food).toHaveLength(5)
    expect(s.workouts).toHaveLength(2)
    expect(s.totals.total_calories).toBe(EARLIER.calories + 2 * (143 + 205))
  })
})

describe('nothing to log: Gemini returns an empty list', () => {
  // The five inputs that were saved anyway before the non-log fix. The stub
  // decides what Gemini says; whether the real model says it is measured by
  // the live eval (docs/quick-log-eval.md). This checks what the app does then.
  const KNOWN_FAILURES = [
    'how many calories are in a banana?',
    "I'm going to go for a run later tonight",
    'I skipped breakfast today',
    'is creatine safe to take every day?',
    'remind me to log lunch later',
  ]

  it.each(KNOWN_FAILURES)(
    'saves no rows, records no request and leaves the totals unchanged: "%s"',
    async (input) => {
      splitReturns([])
      const result = await quickLog(input, crypto.randomUUID())
      expect(result).toEqual({ success: true, nothingToLog: true, items: [] })
      const s = await stored()
      expect(s.food.map((f) => f.food_name)).toEqual(['earlier oatmeal'])
      expect(s.workouts).toEqual([])
      expect(s.totals).toEqual(BEFORE_ENTRY)
      expect(s.requests).toEqual([])
    }
  )

  it('writes nothing on a retry with the same request id either', async () => {
    splitReturns([])
    const requestId = crypto.randomUUID()
    const first = await quickLog('remind me to log lunch later', requestId)
    const retry = await quickLog('remind me to log lunch later', requestId)
    expect(retry).toEqual(first)
    const s = await stored()
    expect(s.food).toHaveLength(1)
    expect(s.totals).toEqual(BEFORE_ENTRY)
    expect(s.requests).toEqual([])
  })

  it('saves only the eggs from "I ate two eggs. Is creatine safe?", once', async () => {
    splitReturns([EGGS])
    const requestId = crypto.randomUUID()
    const result = await quickLog('I ate two eggs. Is creatine safe?', requestId)
    expect(result.success).toBe(true)
    const s = await stored()
    expect(s.food.map((f) => f.food_name)).toEqual(['Two eggs', 'earlier oatmeal'])
    expect(s.workouts).toEqual([])
    expect(s.totals).toEqual(expectedTotals([EARLIER, NUTRITION['two eggs']], 0, 0))
    expect(s.requests).toEqual([{ request_id: requestId, committed: true }])
  })
})
