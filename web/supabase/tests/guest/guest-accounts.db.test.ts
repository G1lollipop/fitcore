/**
 * Guest ("Try the demo") database functions, against a real PostgreSQL with
 * `20261202120000_guest_demo_accounts.sql` applied verbatim (see
 * ../quick-log/global-setup.ts):
 *
 * - `consume_guest_ai_credit` enforces the per-guest and the shared 24-hour
 *   limits, records nothing when it refuses, and holds under concurrent calls;
 * - `delete_expired_guest_accounts` removes only anonymous accounts older than
 *   the cut-off, with every row keyed to them, and nothing of anyone else's.
 *
 * Calls run as `service_role`, as PostgREST does. Run with `npm run test:db`.
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'

let pool: pg.Pool

async function asServiceRole<T>(sql: string, values: unknown[] = []): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query('set local role service_role')
    const { rows } = await client.query(sql, values)
    await client.query('commit')
    return rows[0]?.result as T
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

const charge = (userId: string, guestLimit: number, dailyLimit: number) =>
  asServiceRole<string>(
    'select public.consume_guest_ai_credit($1::uuid, $2::int, $3::int) as result',
    [userId, guestLimit, dailyLimit]
  )

async function createUser(opts: { anonymous: boolean; ageHours: number }): Promise<string> {
  const id = randomUUID()
  await pool.query(
    `insert into auth.users (id, is_anonymous, created_at)
     values ($1, $2, now() - make_interval(hours => $3))`,
    [id, opts.anonymous, opts.ageHours]
  )
  return id
}

async function usageCount(userId?: string): Promise<number> {
  const { rows } = userId
    ? await pool.query('select count(*)::int as n from public.guest_ai_usage where user_id = $1', [userId])
    : await pool.query('select count(*)::int as n from public.guest_ai_usage')
  return rows[0].n
}

beforeAll(() => {
  pool = new pg.Pool({ connectionString: inject('quickLogDbUrl'), max: 12 })
})

afterAll(async () => {
  await pool.end()
})

beforeEach(async () => {
  await pool.query('delete from public.guest_ai_usage')
})

describe('consume_guest_ai_credit', () => {
  it('allows a guest up to their limit, then refuses without recording', async () => {
    const guest = await createUser({ anonymous: true, ageHours: 0 })
    expect(await charge(guest, 2, 100)).toBe('ok')
    expect(await charge(guest, 2, 100)).toBe('ok')
    expect(await charge(guest, 2, 100)).toBe('guest_limit')
    expect(await usageCount(guest)).toBe(2)
  })

  it('caps all guests together over 24 hours', async () => {
    const [a, b, c] = await Promise.all(
      [1, 2, 3].map(() => createUser({ anonymous: true, ageHours: 0 }))
    )
    expect(await charge(a, 5, 2)).toBe('ok')
    expect(await charge(b, 5, 2)).toBe('ok')
    expect(await charge(c, 5, 2)).toBe('daily_limit')
    expect(await usageCount(c)).toBe(0)
  })

  it('does not count uses older than 24 hours toward the shared cap', async () => {
    const old = await createUser({ anonymous: true, ageHours: 48 })
    await pool.query(
      `insert into public.guest_ai_usage (user_id, used_at) values ($1, now() - interval '25 hours')`,
      [old]
    )
    const fresh = await createUser({ anonymous: true, ageHours: 0 })
    expect(await charge(fresh, 5, 1)).toBe('ok')
    expect(await charge(fresh, 5, 1)).toBe('daily_limit')
  })

  it('grants exactly the limit under concurrent calls', async () => {
    const guest = await createUser({ anonymous: true, ageHours: 0 })
    const results = await Promise.all(Array.from({ length: 10 }, () => charge(guest, 3, 100)))
    expect(results.filter((r) => r === 'ok')).toHaveLength(3)
    expect(results.filter((r) => r === 'guest_limit')).toHaveLength(7)
    expect(await usageCount(guest)).toBe(3)
  })

  it('rejects malformed requests', async () => {
    const guest = await createUser({ anonymous: true, ageHours: 0 })
    await expect(charge(guest, -1, 5)).rejects.toMatchObject({ code: '22023' })
  })

  it('is not callable by browser roles', async () => {
    const guest = await createUser({ anonymous: true, ageHours: 0 })
    for (const role of ['anon', 'authenticated']) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        await client.query(`set local role ${role}`)
        await expect(
          client.query('select public.consume_guest_ai_credit($1::uuid, 5, 5)', [guest])
        ).rejects.toMatchObject({ code: '42501' })
      } finally {
        await client.query('rollback').catch(() => {})
        client.release()
      }
    }
  })
})

describe('delete_expired_guest_accounts', () => {
  /** One plan, settings, logs, chat rows and AI usage for a user. */
  async function giveData(userId: string) {
    const {
      rows: [plan],
    } = await pool.query(
      `insert into public.workout_plans (creator_id, name) values ($1, 'Sample plan') returning id`,
      [userId]
    )
    await pool.query(
      `insert into public.user_settings (user_id, current_plan_id, target_calories) values ($1, $2, 2000)`,
      [userId, plan.id]
    )
    await pool.query(
      `insert into public.food_logs (user_id, date, food_name, calories) values ($1, current_date, 'Oatmeal', 300)`,
      [userId]
    )
    await pool.query(
      `insert into public.workout_logs (user_id, date, workout_name, plan_id) values ($1, current_date, 'Push', $2)`,
      [userId, plan.id]
    )
    await pool.query(
      `insert into public.daily_stats (user_id, date, total_calories) values ($1, current_date, 300)`,
      [userId]
    )
    await pool.query(`insert into public.chat_messages (user_id, content) values ($1, 'hi')`, [userId])
    await pool.query(`insert into public.chat_trace (user_id) values ($1)`, [userId])
    await pool.query(`insert into public.chat_message_feedback (user_id) values ($1)`, [userId])
    await pool.query(`insert into public.guest_ai_usage (user_id) values ($1)`, [userId])
  }

  async function remaining(userId: string) {
    const count = async (table: string, column = 'user_id') =>
      (
        await pool.query(`select count(*)::int as n from public.${table} where ${column}::text = $1`, [
          userId,
        ])
      ).rows[0].n as number
    return {
      user: (await pool.query('select count(*)::int as n from auth.users where id = $1', [userId]))
        .rows[0].n as number,
      plans: await count('workout_plans', 'creator_id'),
      settings: await count('user_settings'),
      food: await count('food_logs'),
      workouts: await count('workout_logs'),
      stats: await count('daily_stats'),
      chat: await count('chat_messages'),
      traces: await count('chat_trace'),
      feedback: await count('chat_message_feedback'),
      usage: await count('guest_ai_usage'),
    }
  }

  const NOTHING = {
    user: 0, plans: 0, settings: 0, food: 0, workouts: 0,
    stats: 0, chat: 0, traces: 0, feedback: 0, usage: 0,
  }
  const ONE_OF_EACH = {
    user: 1, plans: 1, settings: 1, food: 1, workouts: 1,
    stats: 1, chat: 1, traces: 1, feedback: 1, usage: 1,
  }

  it('removes expired guests and everything keyed to them, and nothing else', async () => {
    const expiredGuest = await createUser({ anonymous: true, ageHours: 80 })
    const recentGuest = await createUser({ anonymous: true, ageHours: 2 })
    const oldRealUser = await createUser({ anonymous: false, ageHours: 24 * 400 })
    for (const id of [expiredGuest, recentGuest, oldRealUser]) await giveData(id)

    const deleted = await asServiceRole<number>(
      `select public.delete_expired_guest_accounts(interval '3 days', 500) as result`
    )

    expect(deleted).toBeGreaterThanOrEqual(1)
    expect(await remaining(expiredGuest)).toEqual(NOTHING)
    expect(await remaining(recentGuest)).toEqual(ONE_OF_EACH)
    expect(await remaining(oldRealUser)).toEqual(ONE_OF_EACH)
  })

  it('returns 0 when there is nothing to delete', async () => {
    await asServiceRole(`select public.delete_expired_guest_accounts(interval '3 days', 500) as result`)
    expect(
      await asServiceRole<number>(
        `select public.delete_expired_guest_accounts(interval '3 days', 500) as result`
      )
    ).toBe(0)
  })

  it('refuses a cut-off short enough to catch a guest mid-visit', async () => {
    await expect(
      asServiceRole(`select public.delete_expired_guest_accounts(interval '5 minutes', 500) as result`)
    ).rejects.toMatchObject({ code: '22023' })
  })
})
