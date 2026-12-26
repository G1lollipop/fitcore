import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import type { ChatMessage } from '@/app/actions/chat'
import { en } from '@/lib/i18n/dictionaries/en'
import { AIChatWidget } from '../ai-chat-widget'
import { CoachProvider, useCoach } from '../coach-context'

const mocks = vi.hoisted(() => ({ history: vi.fn(), feedback: vi.fn() }))
vi.mock('@/app/actions/chat', () => ({
  listChatConversations: async () => ({ success: true, conversations: [] }),
  getChatHistory: mocks.history,
  clearChatHistory: vi.fn(),
  submitMessageFeedback: mocks.feedback,
}))

const text = en.aiChat
const CITATION = { title: 'Protein and muscle', source: 'a.txt', snippet: 'Eat enough.' }

function Opener() {
  const { open } = useCoach()
  return <button onClick={() => open()}>open</button>
}
/** Opens the coach on a stored conversation with one answer. */
async function reopen(stored?: ChatMessage['stored']) {
  mocks.history.mockResolvedValue({
    success: true,
    messages: [
      { role: 'user', content: 'How much protein?' },
      { role: 'assistant', content: 'About 120 g.', ...(stored && { stored }) },
    ],
  })
  render(
    <CoachProvider>
      <Opener />
      <AIChatWidget userId="user-1" />
    </CoachProvider>
  )
  const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 })
  await user.click(screen.getByText('open'))
  await screen.findByText('About 120 g.')
  return user
}
const thumb = (name: string) => screen.queryByRole('button', { name })

MotionGlobalConfig.skipAnimations = true
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  Element.prototype.scrollIntoView = () => {}
})

it('shows the works, the label and thumbs that work', async () => {
  mocks.feedback.mockResolvedValue({ success: true })
  const user = await reopen({ mode: 'knowledge', citations: [CITATION], serverMessageId: 'm1' })
  expect(screen.getByText(text.citations)).toBeInTheDocument()
  expect(screen.getByText(CITATION.title)).toBeInTheDocument()
  expect(screen.getByText(text.modeLabel.knowledge)).toBeInTheDocument()
  expect(screen.queryByText(text.researchUnavailable)).not.toBeInTheDocument()

  await user.click(thumb(text.feedback.helpful)!)
  await waitFor(() => expect(thumb(text.feedback.helpful)).toHaveAttribute('aria-pressed', 'true'))
  expect(mocks.feedback).toHaveBeenCalledExactlyOnceWith({ messageId: 'm1', rating: 1, citations: [CITATION] })
})

it('gives no label when nobody knows whether the answer uses the log', async () => {
  await reopen({ mode: 'knowledge', citations: [CITATION], logAdded: true, serverMessageId: 'm1' })
  expect(screen.getByText(CITATION.title)).toBeInTheDocument()
  for (const label of Object.values(text.modeLabel)) expect(screen.queryByText(label)).not.toBeInTheDocument()
  expect(thumb(text.feedback.helpful)).toBeInTheDocument()
})

it('says again that the search failed, and shows the rating given before', async () => {
  await reopen({ mode: 'direct', citations: [], researchUnavailable: true, serverMessageId: 'm2', rating: -1 })
  expect(screen.getByText(text.researchUnavailable)).toBeInTheDocument()
  expect(thumb(text.feedback.notHelpful)).toHaveAttribute('aria-pressed', 'true')
  expect(thumb(text.feedback.helpful)).toHaveAttribute('aria-pressed', 'false')
})

it.each([
  ['a changed thumb', { success: true }, 'helpful', 'notHelpful'],
  ['the old thumb after a failed save', { success: false }, 'notHelpful', 'helpful'],
  ['the old thumb without a connection', null, 'notHelpful', 'helpful'],
] as const)('keeps %s when the coach is closed and opened again', async (_, answer, pressed, other) => {
  if (answer) mocks.feedback.mockResolvedValue(answer)
  else mocks.feedback.mockRejectedValue(new TypeError('Failed to fetch'))
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  const user = await reopen({ mode: 'direct', citations: [], serverMessageId: `closed-${_}`, rating: -1 })
  scroll.mockClear()
  await user.click(thumb(text.feedback.helpful)!)
  await waitFor(() => expect(thumb(text.feedback[pressed])).toHaveAttribute('aria-pressed', 'true'))
  await waitFor(() => expect(thumb(text.feedback[pressed])).toBeEnabled())
  // Rating an answer further up must not move the page to the end.
  expect(scroll).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: text.closeChat }))
  await waitFor(() => expect(screen.queryByText('About 120 g.')).not.toBeInTheDocument())
  await user.click(screen.getByText('open'))
  await screen.findByText('About 120 g.')
  expect(thumb(text.feedback[pressed])).toHaveAttribute('aria-pressed', 'true')
  expect(thumb(text.feedback[other])).toHaveAttribute('aria-pressed', 'false')
  expect(mocks.history).toHaveBeenCalledTimes(1)
})

it.each<[string, ChatMessage['stored']]>([
  ['an answer from before', undefined],
  ['an emergency answer', { mode: 'direct', citations: [], emergency: true, serverMessageId: 'm1' }],
])('puts nothing below %s', async (_, stored) => {
  await reopen(stored)
  expect(screen.queryByText(text.modeLabel.direct)).not.toBeInTheDocument()
  expect(thumb(text.feedback.helpful)).not.toBeInTheDocument()
})
