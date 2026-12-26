import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { AIChatWidget } from '../ai-chat-widget'
import { CoachProvider, useCoach } from '../coach-context'

/** Where the keyboard focus is when the coach opens and closes. */
const mocks = vi.hoisted(() => ({ history: vi.fn(), list: vi.fn() }))
vi.mock('@/app/actions/chat', () => ({
  listChatConversations: mocks.list,
  getChatHistory: mocks.history,
  clearChatHistory: vi.fn(),
  submitMessageFeedback: vi.fn(),
}))

let mouse = true
MotionGlobalConfig.skipAnimations = true
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(() => {
  mouse = true
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('fine') && mouse }))
  Element.prototype.scrollIntoView = () => {}
  mocks.history.mockReset().mockResolvedValue({ success: true, messages: [] })
  mocks.list.mockReset().mockResolvedValue({ success: true, conversations: [] })
})

function Page() {
  const { open } = useCoach()
  return (
    <>
      <button onClick={() => open()}>Coach</button>
      <input aria-label="log bar" />
    </>
  )
}
function setup() {
  render(
    <CoachProvider>
      <Page />
      <AIChatWidget userId="user-1" />
    </CoachProvider>
  )
  return userEvent.setup({ delay: null })
}
const box = () => screen.findByRole('textbox', { name: en.aiChat.inputPlaceholder })

it('puts the focus in the box with a mouse, and back on the button when it closes', async () => {
  const user = setup()
  await user.click(screen.getByText('Coach'))
  await waitFor(async () => expect(await box()).toHaveFocus())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.getByText('Coach')).toHaveFocus())
})

it('leaves it alone on a touch screen, where the keyboard would open', async () => {
  mouse = false
  const user = setup()
  await user.click(screen.getByText('Coach'))
  expect(await box()).not.toHaveFocus()
})

it('does not take it from what is being typed when the conversation is there', async () => {
  let arrive = (_: unknown) => {}
  mocks.history.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
  const user = setup()
  await user.click(screen.getByText('Coach'))
  await user.type(screen.getByLabelText('log bar'), 'two eg')
  await act(async () => arrive({ success: true, messages: [] }))
  expect(await box()).not.toHaveFocus()
  expect(screen.getByLabelText('log bar')).toHaveFocus()
})

it('opens without an uncaught error when there is no connection', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const uncaught = vi.fn()
  process.on('unhandledRejection', uncaught)
  mocks.list.mockRejectedValue(new TypeError('Failed to fetch'))
  const user = setup()
  await user.click(screen.getByText('Coach'))
  await box()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  process.off('unhandledRejection', uncaught)
  expect(uncaught).not.toHaveBeenCalled()
})
