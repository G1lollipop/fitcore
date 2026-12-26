// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

type Answer = { data: unknown[] | null; error: { code: string } | null }
const db = vi.hoisted(() => ({ read: vi.fn<(columns: string) => Answer>(), eq: vi.fn() }))

vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1' }),
}))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: (columns: string) => {
        const builder = {
          eq: (...args: unknown[]) => (db.eq(...args), builder),
          order: () => builder,
          limit: () => builder,
          overrideTypes: async () => db.read(columns),
        }
        return builder
      },
    }),
  },
}))

import { getChatHistory } from '../chat'

const CITATION = { title: 'Protein', source: 'protein.txt', snippet: 'Eat enough.' }
const INFO = { mode: 'knowledge', citations: [CITATION], researchUnavailable: false }
const row = (answer_info: unknown, rating?: number, role = 'assistant') => ({
  id: 'm1',
  role,
  content: 'Text',
  answer_info,
  chat_message_feedback: rating === undefined ? [] : [{ rating }],
})
const history = async (...rows: unknown[]) => {
  db.read.mockReturnValue({ data: rows, error: null })
  return (await getChatHistory('c1')).messages
}

beforeEach(() => vi.resetAllMocks())

it('returns what was stored with an answer, its id and the rating', async () => {
  expect(await history(row(INFO, -1))).toEqual([
    { role: 'assistant', content: 'Text', stored: { ...INFO, serverMessageId: 'm1', rating: -1 } },
  ])
  expect((await history(row(INFO)))![0].stored).toEqual({ ...INFO, serverMessageId: 'm1' })
  expect((await history(row({ ...INFO, logAdded: true })))![0].stored).toMatchObject({ logAdded: true })
  expect(db.eq).toHaveBeenCalledWith('user_id', 'user-1')
})

it.each<[string, unknown]>([
  ['nothing, as in an older message', null],
  ['a text', 'x'],
  ['a list', [INFO]],
  ['an unknown label', { ...INFO, mode: 'magic' }],
  ['no works', { mode: 'direct' }],
  ['works that are no list', { ...INFO, citations: { 0: CITATION } }],
  ['a work without a title', { ...INFO, citations: [CITATION, { ...CITATION, title: null }] }],
  ['a note that is a text', { ...INFO, researchUnavailable: 'yes' }],
])('returns the text alone for %s', async (_, info) => {
  expect(await history(row(info, 1))).toEqual([{ role: 'assistant', content: 'Text' }])
})

it('reads nothing into a question', async () => {
  expect(await history(row(INFO, 1, 'user'))).toEqual([{ role: 'user', content: 'Text' }])
})

it.each(['42703', 'PGRST200'])('reads the text alone when the rest cannot be read: %s', async (code) => {
  db.read
    .mockReturnValueOnce({ data: null, error: { code } })
    .mockReturnValueOnce({ data: [{ role: 'user', content: 'Hi' }], error: null })
  expect(await getChatHistory('c1')).toEqual({ success: true, messages: [{ role: 'user', content: 'Hi' }] })
  expect(db.read).toHaveBeenLastCalledWith('role, content')
})

it('reports any other failure at once', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.read.mockReturnValue({ data: null, error: { code: '57014' } })
  expect((await getChatHistory('c1')).success).toBe(false)
  expect(db.read).toHaveBeenCalledTimes(1)
})
