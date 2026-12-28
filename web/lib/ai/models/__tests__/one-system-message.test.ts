// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/models/openai-compatible-client', () => ({ openai: {} }))

import { createChatCompletion, streamChatCompletion, type ChatClient } from '@/lib/ai/models/chat-completion'
import { GEMINI_GENERATION_MODELS } from '@/lib/ai/models/model'

type Messages = Parameters<typeof createChatCompletion>[1]['messages']

/**
 * Google's OpenAI-compatible endpoint keeps only the last system message and
 * says nothing about the others, so a request with two loses its real prompt.
 */
describe('one system message, and it comes first', () => {
  const rules = { role: 'system' as const, content: 'Safety rules' }
  const user = { role: 'user' as const, content: 'Hi' }

  const requests: Array<[string, (create: () => unknown, messages: Messages) => Promise<unknown>]> = [
    [
      'a whole reply',
      (create, messages) => createChatCompletion(GEMINI_GENERATION_MODELS, { messages }, { client: clientOf(create) }),
    ],
    [
      'a whole reply of one model',
      (create, messages) => createChatCompletion(['only'], { messages }, { client: clientOf(create) }),
    ],
    [
      'a streamed reply',
      async (create, messages) => {
        for await (const chunk of streamChatCompletion(
          GEMINI_GENERATION_MODELS,
          { messages },
          { client: clientOf(create) }
        ))
          void chunk
      },
    ],
  ]
  const clientOf = (create: () => unknown) => ({ chat: { completions: { create } } }) as unknown as ChatClient

  const refused: Array<[string, Messages]> = [
    ['a second system message at the end', [rules, user, { role: 'system', content: 'Answer now' }]],
    ['two at the start', [rules, { role: 'system', content: 'More' }, user]],
    ['one after the user', [user, rules]],
    ['a developer message beside it', [rules, { role: 'developer', content: 'More' }, user]],
  ]

  describe.each(requests)('%s', (_, send) => {
    it.each(refused)('is never asked for with %s', async (_label, messages) => {
      const create = vi.fn()
      await expect(send(create, messages)).rejects.toThrow('system message')
      expect(create).not.toHaveBeenCalled()
    })

    it.each<[string, Messages]>([
      ['one system message', [rules, user]],
      ['none', [user]],
    ])('is asked for with %s', async (_label, messages) => {
      const create = vi.fn(async () => (async function* () {})())
      await send(create, messages)
      expect(create).toHaveBeenCalledTimes(1)
    })
  })
})
