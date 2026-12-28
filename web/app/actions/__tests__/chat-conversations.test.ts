// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = {
  conversation_id: string | null
  created_at: string
  role: string | null
  content: string | null
}
const db = vi.hoisted(() => ({
  rows: [] as Row[],
  error: null as null | { message: string },
  calls: [] as unknown[][],
}))

vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1' }),
}))
vi.mock('@/lib/supabaseClient', () => {
  // Read-only on purpose: a write would throw.
  const query = () => {
    let questions = false
    const builder = {
      select: () => builder,
      eq: (...args: unknown[]) => (db.calls.push(['eq', ...args]), builder),
      not: () => builder,
      or: (filter: string) => ((questions = filter === 'role.is.null,role.neq.assistant'), builder),
      order: () => builder,
      range: async (from: number, to: number) => {
        const rows = db.rows.filter((r) => !questions || r.role !== 'assistant')
        return { data: db.error ? null : rows.slice(from, to + 1), error: db.error }
      },
    }
    return builder
  }
  return { supabase: { from: (table: string) => (db.calls.push(['from', table]), query()) } }
})

import { listChatConversations } from '../chat'

/** Newest first, as the query returns them. */
const row = (
  conversation_id: string,
  minute: number,
  role: string | null,
  content: string | null
): Row => ({
  conversation_id,
  created_at: `2026-12-18T12:${String(minute).padStart(2, '0')}:00Z`,
  role,
  content,
})

beforeEach(() => {
  db.rows = []
  db.error = null
  db.calls = []
})

describe('listChatConversations', () => {
  it('titles each conversation from its earliest topic and dates it by its latest question', async () => {
    db.rows = [
      row('b', 9, 'assistant', 'Aim for 1.6 g/kg.'),
      row('b', 8, 'user', '怎么练背？'),
      row('a', 7, 'assistant', 'Creatine is safe.'),
      row('a', 6, 'user', 'And creatine?'),
      row('a', 5, 'assistant', 'About 130 g.'),
      row('a', 4, 'user', 'How much protein do I need?'),
      row('a', 3, 'assistant', 'Hello! How can I help?'),
      row('a', 2, 'user', 'hi'),
    ]
    expect(await listChatConversations()).toEqual({
      success: true,
      conversations: [
        { conversationId: 'b', lastAt: '2026-12-18T12:08:00Z', title: '怎么练背？' },
        {
          conversationId: 'a',
          lastAt: '2026-12-18T12:06:00Z',
          title: 'How much protein do I need?',
        },
      ],
    })
    // One read, scoped to the signed-in user.
    expect(db.calls).toEqual([
      ['from', 'chat_messages'],
      ['eq', 'user_id', 'user-1'],
    ])
  })

  it('still lists a conversation with nothing readable from the user, without borrowing the reply', async () => {
    db.rows = [row('a', 3, 'assistant', 'Hello!'), row('a', 2, 'user', null)]
    const { conversations } = await listChatConversations()
    expect(conversations).toEqual([
      { conversationId: 'a', lastAt: '2026-12-18T12:02:00Z', title: null },
    ])
  })

  it('lists the oldest conversations too, however long the later ones are', async () => {
    db.rows = [
      ...Array.from({ length: 1500 }, () => [
        row('long', 9, 'assistant', 'Sure.'),
        row('long', 8, 'user', 'And then?'),
      ]).flat(),
      row('old', 1, 'user', 'How much protein do I need?'),
    ]
    const { conversations } = await listChatConversations()
    expect(conversations!.map((c) => c.conversationId)).toEqual(['long', 'old'])
    expect(conversations![1]!.title).toBe('How much protein do I need?')
  })

  it.each([999, 1000, 1001])('reads each question once when there are %i', async (count) => {
    db.rows = Array.from({ length: count }, (_, i) => row(`c${i}`, 1, 'user', 'hi'))
    expect((await listChatConversations()).conversations).toHaveLength(count)
  })

  it('reports a failed read', async () => {
    db.error = { message: 'down' }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await listChatConversations()).success).toBe(false)
    log.mockRestore()
  })
})
