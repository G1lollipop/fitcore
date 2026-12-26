import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/ui/toaster'
import { toast } from '@/hooks/use-toast'
import { en } from '@/lib/i18n/dictionaries/en'
import { AIChatWidget } from '../ai-chat-widget'
import { CoachProvider, useCoach } from '../coach-context'

const mocks = vi.hoisted(() => ({ history: vi.fn(), clear: vi.fn(), fetch: vi.fn() }))
vi.mock('@/app/actions/chat', () => ({
  listChatConversations: async () => ({ success: true, conversations: [] }),
  getChatHistory: mocks.history,
  clearChatHistory: mocks.clear,
  submitMessageFeedback: vi.fn(),
}))

const text = en.aiChat
const earlier = {
  success: true,
  messages: [
    { role: 'user', content: 'Earlier question' },
    { role: 'assistant', content: 'Earlier answer' },
  ],
}

function Opener() {
  const { open } = useCoach()
  return <button onClick={() => open()}>open</button>
}
async function openCoach() {
  render(
    <>
      <CoachProvider>
        <Opener />
        <AIChatWidget userId="user-1" />
      </CoachProvider>
      <Toaster />
    </>
  )
  const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 })
  await user.click(screen.getByText('open'))
  return user
}

MotionGlobalConfig.skipAnimations = true
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  act(() => toast({}).dismiss())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal('fetch', mocks.fetch)
  mocks.fetch.mockImplementation(
    async () =>
      new Response('data: {"type":"token","content":"150 g."}\n\ndata: {"type":"done"}\n\n')
  )
})

describe('a conversation that could not be loaded', () => {
  it.each([
    ['the server says so', () => Promise.resolve({ success: false, error: 'down' })],
    ['there is no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is not shown as an empty one when %s, and Try again loads it', async (_, fail) => {
    mocks.history
      .mockImplementationOnce(fail)
      .mockImplementationOnce(fail)
      .mockResolvedValue(earlier)
    const user = await openCoach()
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument()
    expect(screen.queryByText(text.welcome)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
    await waitFor(() => expect(mocks.history).toHaveBeenCalledTimes(2))
    await user.click(await screen.findByRole('button', { name: en.common.tryAgain }))
    expect(await screen.findByText('Earlier answer')).toBeInTheDocument()
    expect(screen.queryByText(text.loadFailed)).not.toBeInTheDocument()
  })

  it('can still be asked something, which a second failure does not take away', async () => {
    mocks.history.mockResolvedValue({ success: false, error: 'down' })
    const user = await openCoach()
    await screen.findByText(text.loadFailed)
    await user.type(screen.getByRole('textbox'), 'How much protein?{Enter}')
    await screen.findByText('150 g.')
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
    await waitFor(() => expect(mocks.history).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('150 g.')).toBeInTheDocument()
    expect(screen.getByText(text.loadFailed)).toBeInTheDocument()
  })

  it('leaves the welcome to one that is really empty', async () => {
    mocks.history.mockResolvedValue({ success: true, messages: [] })
    await openCoach()
    expect(await screen.findByText(text.welcome)).toBeInTheDocument()
    expect(screen.queryByText(text.loadFailed)).not.toBeInTheDocument()
  })
})

it.each([
  [
    'the server says so',
    () => Promise.resolve({ success: false, error: 'Failed to clear history' }),
    en.logForm.edit.tryLater,
  ],
  [
    'there is no connection',
    () => Promise.reject(new TypeError('Failed to fetch')),
    en.errors.NO_ANSWER,
  ],
])('says that a conversation was not cleared when %s, and keeps it', async (_, fail, why) => {
  mocks.history.mockResolvedValue(earlier)
  mocks.clear.mockImplementation(fail)
  const user = await openCoach()
  await screen.findByText('Earlier answer')
  await user.click(screen.getByRole('button', { name: text.clearSession }))
  expect(await screen.findByText(text.clearFailed)).toBeInTheDocument()
  expect(screen.getByText(why)).toBeInTheDocument()
  expect(screen.getByText('Earlier answer')).toBeInTheDocument()
})
