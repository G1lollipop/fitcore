import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AIChatWidget } from '../ai-chat-widget'
import { CoachProvider, useCoach } from '../coach-context'

type History = { success: true; messages: { role: 'user' | 'assistant'; content: string }[] }

const mocks = vi.hoisted(() => ({ list: vi.fn(), history: vi.fn(), fetch: vi.fn() }))

vi.mock('@/app/actions/chat', () => ({
  listChatConversations: mocks.list,
  getChatHistory: mocks.history,
  clearChatHistory: vi.fn(),
}))
// The conversation as text; the real window has its own tests.
vi.mock('../chat-window', () => ({
  ChatWindow: (props: {
    isLoadingHistory: boolean
    messages: { id: string; content: string }[]
    onStartNewChat: () => void
    onClose: () => void
  }) => (
    <div role="dialog">
      <p data-testid="log">
        {props.isLoadingHistory ? 'loading' : props.messages.map((m) => m.content).join('|')}
      </p>
      <button onClick={props.onStartNewChat}>new</button>
      <button onClick={props.onClose}>close</button>
    </div>
  ),
}))

function Openers() {
  const { open } = useCoach()
  return (
    <>
      <button onClick={() => open()}>open</button>
      <button onClick={() => open('How much protein?')}>ask</button>
    </>
  )
}

function setup() {
  render(
    <CoachProvider>
      <Openers />
      <AIChatWidget userId="user-1" />
    </CoachProvider>
  )
  const user = userEvent.setup({ delay: null })
  return { click: (name: string) => user.click(screen.getByRole('button', { name })) }
}

/** Holds the history read until the test releases it. */
function holdHistory() {
  let release!: (value: History) => void
  mocks.history.mockReturnValueOnce(new Promise<History>((resolve) => (release = resolve)))
  return (messages: History['messages']) => act(async () => release({ success: true, messages }))
}

const log = () => screen.getByTestId('log')
const earlier: History['messages'] = [{ role: 'user', content: 'Earlier question' }]

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  mocks.list.mockResolvedValue({ success: true, conversations: [] })
  mocks.history.mockResolvedValue({ success: true, messages: earlier })
  mocks.fetch.mockImplementation(
    async () => new Response('data: {"type":"token","content":"150 g"}\n\ndata: {"type":"done"}\n\n')
  )
  vi.stubGlobal('fetch', mocks.fetch)
})

describe('opening the coach for the first time', () => {
  it('reads nothing until it is opened, then loads once', async () => {
    const { click } = setup()
    expect(mocks.history).not.toHaveBeenCalled()
    expect(mocks.list).not.toHaveBeenCalled()

    const release = holdHistory()
    await click('open')
    expect(log()).toHaveTextContent('loading')
    await release(earlier)
    expect(log()).toHaveTextContent('Earlier question')

    await click('close')
    await click('open')
    expect(log()).toHaveTextContent('Earlier question')
    expect(mocks.history).toHaveBeenCalledTimes(1)
    expect(mocks.list).toHaveBeenCalledTimes(1)
  })

  it('sends a queued prompt once, after the history it belongs under', async () => {
    const { click } = setup()
    const release = holdHistory()
    await click('ask')
    expect(mocks.fetch).not.toHaveBeenCalled()

    await release(earlier)
    await waitFor(() => expect(log()).toHaveTextContent('Earlier question|How much protein?|150 g'))
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it('sends a prompt at once when the coach is open already', async () => {
    const { click } = setup()
    await click('open')
    await waitFor(() => expect(log()).toHaveTextContent('Earlier question'))
    await click('ask')
    await waitFor(() => expect(log()).toHaveTextContent('How much protein?|150 g'))
    await click('close')
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps a prompt that comes while an answer is written until that has ended', async () => {
    const { click } = setup()
    let end!: (value: Response) => void
    mocks.fetch.mockReturnValueOnce(new Promise<Response>((resolve) => (end = resolve)))
    await click('ask')
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    await click('ask')
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    await act(async () => end(new Response('data: {"type":"token","content":"1"}\n\ndata: {"type":"done"}\n\n')))
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
  })

  it('still sends the queued prompt when the coach is closed before the history arrives', async () => {
    const { click } = setup()
    const release = holdHistory()
    await click('ask')
    await click('close')
    await release([])
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
  })

  it('still sends the queued prompt when the history cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.history.mockRejectedValueOnce(new Error('offline'))
    const { click } = setup()
    await click('ask')
    await waitFor(() => expect(log()).toHaveTextContent('How much protein?|150 g'))
  })

  it('keeps a new conversation empty when the old history arrives late', async () => {
    const { click } = setup()
    const release = holdHistory()
    await click('open')
    await click('new')
    await release(earlier)
    expect(log()).toBeEmptyDOMElement()
  })
})
