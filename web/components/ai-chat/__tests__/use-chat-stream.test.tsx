import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { useChatStream } from '../hooks/use-chat-stream'
import type { Message } from '../types'

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@/lib/i18n/dictionaries/en')
  return { useLanguage: () => ({ t: en }) }
})

/** A fetch reply whose body is exactly `body` (an SSE stream). */
function sseResponse(body: string, init: ResponseInit = { status: 200 }) {
  return new Response(body, init)
}

async function ask(response: Response | Error, question = 'How many calories should I eat?') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (response instanceof Error) throw response
      return response
    })
  )
  const { result } = renderHook(() => {
    const [messages, setMessages] = useState<Message[]>([])
    return { messages, ...useChatStream({ conversationId: 'c1', setMessages }) }
  })
  await act(() => result.current.sendMessage(question))
  const answer = result.current.messages.find((m) => m.role === 'assistant')!
  return { answer, isTyping: result.current.isTyping }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useChatStream', () => {
  it('shows a streamed answer and finishes on `done`', async () => {
    const { answer, isTyping } = await ask(
      sseResponse(
        'data: {"type":"token","content":"About 2,600"}\n\n' +
          'data: {"type":"token","content":" kcal a day."}\n\n' +
          'data: {"type":"done","mode":"knowledge","citations":[{"title":"Guide","source":"kb","snippet":"…"}],"toolsUsed":["query_knowledge_base"],"logAdded":true,"meta":{}}\n\n'
      )
    )
    expect(answer.content).toBe('About 2,600 kcal a day.')
    expect(answer.isStreaming).toBe(false)
    expect(answer.citations).toHaveLength(1)
    expect(answer.logAdded).toBe(true)
    expect(isTyping).toBe(false)
  })

  it('stops the cursor and says so when the stream is cut off after some text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { answer } = await ask(sseResponse('data: {"type":"token","content":"Most adults need roughly"}\n\n'))
    expect(answer.isStreaming).toBe(false)
    expect(answer.content).toBe(`Most adults need roughly\n\n${en.aiChat.interrupted}`)
  })

  it('never leaves a blank, blinking reply when the stream closes with nothing', async () => {
    const { answer } = await ask(sseResponse(''))
    expect(answer.isStreaming).toBe(false)
    expect(answer.content).toBe(en.aiChat.interrupted)
  })

  it('says the coach is busy, instead of showing provider text, when no model can answer', async () => {
    const { answer } = await ask(sseResponse('data: {"type":"error","code":"ai_unavailable","message":""}\n\n'))
    expect(answer.content).toBe(en.aiChat.busy)
    expect(answer.isStreaming).toBe(false)
  })

  it('explains a failed request in plain words, without its status code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = (status: number, question?: string) => ask(new Response('{}', { status }), question)
    expect((await failed(500)).answer.content).toBe(en.aiChat.streamError)
    expect((await failed(400)).answer.content).toBe(en.aiChat.streamError)
    expect((await failed(401)).answer.content).toBe(en.errors.UNAUTHORIZED)
    expect((await failed(400, 'a'.repeat(2001))).answer.content).toBe('Too long: 2,001 of 2,000 characters.')
  })

  it.each([
    ['demo_limit', en.errors.DEMO_LIMIT_REACHED],
    ['demo_daily_limit', en.errors.DEMO_DAILY_LIMIT],
  ])('keeps the specific message for %s', async (code, text) => {
    const { answer } = await ask(sseResponse(`data: {"type":"error","code":"${code}","message":""}\n\n`))
    expect(answer.content).toBe(text)
  })

  it('never shows the text of an error event', async () => {
    const { answer } = await ask(
      sseResponse('data: {"type":"error","message":"connect ECONNREFUSED 10.0.0.7:5432"}\n\n')
    )
    expect(answer.content).toBe(en.aiChat.streamError)
  })

  it.each([
    ['answer_cut', en.aiChat.interrupted],
    ['timeout', en.aiChat.timeout],
    ['ai_unavailable', en.aiChat.busy],
    [undefined, en.aiChat.streamError],
  ])('keeps text that already streamed and says why it ended: %s', async (code, reason) => {
    const { answer } = await ask(
      sseResponse(
        'data: {"type":"token","content":"Most adults need roughly"}\n\n' +
          `data: ${JSON.stringify({ type: 'error', code, message: 'stream failed' })}\n\n`
      )
    )
    expect(answer.isStreaming).toBe(false)
    expect(answer.content).toBe(`Most adults need roughly\n\n${reason}`)
  })

  it.each([
    ...['answer_cut', 'timeout', 'ai_unavailable', 'demo_limit', 'demo_daily_limit', undefined].map(
      (code) => `data: ${JSON.stringify({ type: 'error', code, message: '' })}\n\n`
    ),
    '', // The connection dropped.
  ])('says nothing after an emergency sentence, and offers no other try: %s', async (end) => {
    const { answer, isTyping } = await ask(
      sseResponse(
        'data: {"type":"token","content":"Call 911","emergency":true}\n\n' +
          `data: {"type":"token","content":" now.\\n\\n"}\n\n${end}`
      )
    )
    expect(answer.content.trim()).toBe('Call 911 now.')
    expect(answer.retry).toBeUndefined()
    expect(answer.isStreaming).toBe(false)
    expect(isTyping).toBe(false)
  })

  it('keeps the text that arrived when the connection drops', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let reads = 0
    const { answer } = await ask(
      new Response(
        new ReadableStream({
          pull(stream) {
            if (reads++ > 0) stream.error(new TypeError('network error'))
            else {
              const token = 'data: {"type":"token","content":"Eat more"}\n\n'
              stream.enqueue(new TextEncoder().encode(token))
            }
          },
        })
      )
    )
    expect(answer.content).toBe(`Eat more\n\n${en.aiChat.interrupted}`)
  })

  it('names the connection when nothing came back, and can ask again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { answer } = await ask(new TypeError('Failed to fetch'))
    expect(answer.content).toBe(en.aiChat.noConnection)
    expect(answer.retry).toBe('How many calories should I eat?')
  })
})
