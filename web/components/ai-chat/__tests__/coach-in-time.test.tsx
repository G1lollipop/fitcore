import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COACH_SILENCE_MS } from '@/lib/ai/coach-limits'
import { en } from '@/lib/i18n/dictionaries/en'
import type { AgentSSEEvent } from '@/lib/ai/types'
import { ChatBody } from '../chat-body'
import { useChatStream } from '../hooks/use-chat-stream'
import type { Message } from '../types'

vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))

const QUESTION = 'How much protein do I need?'

/** The server's side of one answer, sent event by event. */
function openStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
  return {
    respond: (_url: string, init?: RequestInit) => {
      // As in a browser: aborting the request breaks off the body being read.
      init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason))
      return Promise.resolve(new Response(body))
    },
    send: (event: AgentSSEEvent) =>
      act(async () => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))),
    close: () => act(async () => controller.close()),
  }
}

function setup() {
  const { result } = renderHook(() => {
    const [messages, setMessages] = useState<Message[]>([])
    return { messages, ...useChatStream({ conversationId: 'c1', setMessages }) }
  })
  return {
    ask: () => act(async () => void result.current.sendMessage(QUESTION)),
    stop: () => act(async () => result.current.stop()),
    retry: () => act(async () => void result.current.retry(result.current.messages.at(-1)!)),
    answer: () => result.current.messages.at(-1)!,
    questions: () => result.current.messages.filter((m) => m.role === 'user').map((m) => m.content),
    isTyping: () => result.current.isTyping,
  }
}

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('waiting for the coach', () => {
  it('keeps the step the server last reported', async () => {
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    expect(coach.answer().step).toBeUndefined()
    for (const step of ['planning', 'searching', 'writing'] as const) {
      await server.send({ type: 'status', step })
      expect(coach.answer().step).toBe(step)
    }
  })

  it('stops the request, keeps the text and offers the question again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    await server.send({ type: 'token', content: 'About 1.6 g' })
    await coach.stop()

    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
    expect(coach.answer()).toMatchObject({
      content: `About 1.6 g\n\n${en.aiChat.stopped}`,
      isStreaming: false,
      retry: QUESTION,
    })
    expect(coach.isTyping()).toBe(false)
    expect(log).not.toHaveBeenCalled()
  })

  it('leaves an emergency sentence alone when the user stops', async () => {
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    await server.send({ type: 'token', content: 'Call 911 now.', emergency: true })
    await coach.stop()
    expect(coach.answer()).toMatchObject({ content: 'Call 911 now.', isStreaming: false })
    expect(coach.answer().retry).toBeUndefined()
  })

  it('ends a connection that went silent, and not one that still reports', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    await act(() => vi.advanceTimersByTimeAsync(COACH_SILENCE_MS - 1000))
    await server.send({ type: 'status', step: 'writing' })
    await act(() => vi.advanceTimersByTimeAsync(COACH_SILENCE_MS - 1000))
    expect(coach.isTyping()).toBe(true)

    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(coach.answer()).toMatchObject({ content: en.aiChat.timeout, isStreaming: false, retry: QUESTION })
    expect(coach.isTyping()).toBe(false)
  })

  it('asks again in place of the failed turn', async () => {
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    await server.send({ type: 'error', code: 'timeout', message: '' })
    await server.close()
    expect(coach.answer()).toMatchObject({ content: en.aiChat.timeout, retry: QUESTION })

    const second = openStream()
    fetchMock.mockImplementation(second.respond)
    await coach.retry()
    await second.send({ type: 'token', content: '120 g a day.' })
    await second.close()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).message).toBe(QUESTION)
    expect(coach.questions()).toEqual([QUESTION])
    expect(coach.answer().content).toContain('120 g a day.')
  })

  it('does not offer the question again when the demo allowance is used up', async () => {
    const server = openStream()
    fetchMock.mockImplementation(server.respond)
    const coach = setup()
    await coach.ask()
    await server.send({ type: 'error', code: 'demo_limit', message: '' })
    await server.close()
    expect(coach.answer().retry).toBeUndefined()
  })
})

describe('what the coach window shows', () => {
  const question: Message = { id: 'q', role: 'user', content: QUESTION, timestamp: '' }
  const answer = (rest: Partial<Message>): Message => ({ id: 'a', role: 'assistant', content: '', timestamp: '', ...rest })
  const onRetry = vi.fn()
  const show = (messages: Message[], isTyping = false) =>
    render(
      <ChatBody
        messages={messages}
        isTyping={isTyping}
        input=""
        setInput={() => {}}
        onSend={() => {}}
        onStop={() => {}}
        onRetry={onRetry}
        bottomRef={{ current: null }}
      />
    )

  it('names the step until the first word', () => {
    show([question, answer({ isStreaming: true, step: 'searching' })], true)
    expect(screen.getByRole('status')).toHaveTextContent(en.aiChat.step.searching)
  })

  it('shows no marker of an answer that was saved with some', () => {
    show([question, answer({ content: 'Eat more protein [1]. Sleep well [2, 3].' })])
    expect(screen.getByRole('status')).toHaveTextContent('Eat more protein. Sleep well.')
  })

  it.each(['knowledge', 'hybrid'] as const)('does not say that an answer is from research (%s)', (mode) => {
    const { container } = show([question, answer({ content: 'Sleep well.', mode })])
    expect(container.textContent).not.toMatch(/research/i)
  })

  it('gives no label when nobody knows whether the answer uses the log', () => {
    const finished = { content: 'Sleep well.', mode: 'knowledge', serverMessageId: 'm1' } as const
    const { unmount } = show([question, answer(finished)])
    expect(screen.getByText(en.aiChat.modeLabel.knowledge!)).toBeInTheDocument()
    unmount()
    show([question, answer({ ...finished, logAdded: true })])
    expect(screen.queryByText(en.aiChat.modeLabel.knowledge!)).not.toBeInTheDocument()
    expect(screen.queryByText(en.aiChat.modeLabel.hybrid!)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.aiChat.feedback.helpful })).toBeInTheDocument()
  })

  it('says itself that research was not available', () => {
    show([question, answer({ content: 'Eat more protein.', researchUnavailable: true })])
    expect(screen.getByText(en.aiChat.researchUnavailable)).toBeInTheDocument()
  })

  it('shows only the text of an emergency answer', () => {
    const finished = { content: 'Call 911 now.', mode: 'direct', timestamp: '9:41', serverMessageId: 'm1' } as const
    const { unmount } = show([question, answer(finished)])
    expect(screen.getByText(en.aiChat.modeLabel.direct)).toBeInTheDocument()
    unmount()

    show([question, answer({ ...finished, emergency: true })])
    expect(screen.getByText('Call 911 now.')).toBeInTheDocument()
    expect(screen.queryByText(en.aiChat.modeLabel.direct)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.aiChat.feedback.helpful })).not.toBeInTheDocument()
  })

  it('offers Try again on the last answer only', async () => {
    const failed = answer({ content: en.aiChat.busy, retry: QUESTION, researchUnavailable: true })
    const { unmount } = show([question, failed])
    // The note is about an answer, and there is none.
    expect(screen.queryByText(en.aiChat.researchUnavailable)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: en.common.tryAgain }))
    expect(onRetry).toHaveBeenCalledWith(failed)
    unmount()

    show([question, failed, { ...question, id: 'q2' }, answer({ id: 'a2', content: 'Fine.' })])
    expect(screen.queryByRole('button', { name: en.common.tryAgain })).not.toBeInTheDocument()
  })
})
