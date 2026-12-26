// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rows: [] as { id: number; user_id: string }[], fail: '' }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      let rows = db.rows
      let deletes = false
      const query = {
        select: () => query,
        delete: () => ((deletes = true), query),
        eq: (key: 'id' | 'user_id', value: unknown) => (
          (rows = rows.filter((row) => row[key] === value)),
          query
        ),
        order: () => ((rows = [...rows].sort((a, b) => b.id - a.id)), query),
        limit: () => query,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        // As in the database, only one of two deletes gets the row.
        then: (done: (result: unknown) => unknown) =>
          Promise.resolve()
            .then(() => {
              if (deletes && db.fail) return { data: null, error: { message: db.fail } }
              const gone = rows.filter((row) => db.rows.includes(row))
              db.rows = db.rows.filter((row) => !gone.includes(row))
              return { data: gone, error: null }
            })
            .then(done),
      }
      return query
    },
  },
}))

import { refundGuestAiCredit } from '../guest-ai-credit'

const use = (id: number, user_id = 'guest-1') => ({ id, user_id })
beforeEach(() => {
  db.rows = [use(1), use(2), use(3), use(4, 'guest-2')]
  db.fail = ''
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('gives back one action for each of two that failed at once', async () => {
  await Promise.all([refundGuestAiCredit('guest-1', true), refundGuestAiCredit('guest-1', true)])
  expect(db.rows).toEqual([use(1), use(4, 'guest-2')])
})

it('gives back one for one, none twice after an error, and none to a signed-up user', async () => {
  await refundGuestAiCredit('guest-1', true)
  expect(db.rows).toEqual([use(1), use(2), use(4, 'guest-2')])
  db.fail = 'connection reset'
  await refundGuestAiCredit('guest-1', true)
  db.fail = ''
  await refundGuestAiCredit('guest-1', false)
  expect(db.rows).toHaveLength(3)
})
