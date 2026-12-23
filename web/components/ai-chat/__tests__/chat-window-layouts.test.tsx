import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { KNOWLEDGE_TOPICS } from '@/components/knowledge/starters'
import { ChatWindow } from '../chat-window'
import type { Message } from '../types'

vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))

const baseProps = (): ComponentProps<typeof ChatWindow> => ({
  conversationId: 'c1',
  sessionOptions: [
    { conversationId: 'c1', title: 'Session One', lastAt: '2026-12-18T12:00:00Z' },
    { conversationId: 'c2', title: 'Session Two', lastAt: '2026-12-18T11:00:00Z' },
  ],
  isLoadingHistory: false,
  messages: [],
  isTyping: false,
  input: '',
  setInput: vi.fn(),
  onClose: vi.fn(),
  onSwitchConversation: vi.fn(),
  onStartNewChat: vi.fn(),
  onClearHistory: vi.fn(),
  onStop: vi.fn(),
  onRetry: vi.fn(),
  onSend: vi.fn(),
})

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('ChatWindow layouts (C1 regression)', () => {
  it('mounts separate phone and desktop containers with distinct close labels and complementary role only on desktop', async () => {
    const user = userEvent.setup({ delay: null })
    const props = baseProps()
    const { container } = render(<ChatWindow {...props} />)

    const [phone, desktop] = Array.from(container.children) as [HTMLElement, HTMLElement]
    expect(phone).toHaveClass('md:hidden')
    expect(phone).not.toHaveAttribute('role', 'complementary')
    expect(desktop).toHaveClass('hidden', 'md:flex')
    expect(desktop).toHaveAttribute('role', 'complementary')
    expect(desktop).toHaveAttribute('aria-label', en.aiChat.coach)

    await user.click(within(phone).getByRole('button', { name: en.aiChat.closeChat }))
    await user.click(within(desktop).getByRole('button', { name: en.aiChat.close }))
    expect(props.onClose).toHaveBeenCalledTimes(2)

    await user.click(within(phone).getByRole('button', { name: en.aiChat.clearSession }))
    await user.click(within(desktop).getByRole('button', { name: en.aiChat.clearSession }))
    expect(props.onClearHistory).toHaveBeenCalledTimes(2)

    await user.click(within(phone).getByRole('button', { name: en.aiChat.newSession }))
    await user.click(within(desktop).getByRole('button', { name: en.aiChat.newSession }))
    expect(props.onStartNewChat).toHaveBeenCalledTimes(2)

    for (const panel of [phone, desktop]) {
      await user.click(within(panel).getByRole('button', { name: en.aiChat.switchSession('Session One') }))
      await user.click(
        within(screen.getByRole('dialog', { name: en.aiChat.conversations })).getByRole('button', {
          name: /Session Two/,
        })
      )
    }
    expect(props.onSwitchConversation).toHaveBeenCalledTimes(2)
    expect(props.onSwitchConversation).toHaveBeenCalledWith('c2')
  })

  it('shows history spinner and header loading label when conversation id is empty', () => {
    const { container } = render(
      <ChatWindow {...baseProps()} conversationId="" isLoadingHistory />
    )
    const [phone, desktop] = Array.from(container.children) as [HTMLElement, HTMLElement]

    expect(within(phone).getByText('Loading...')).toBeInTheDocument()
    expect(within(desktop).getByText('Loading...')).toBeInTheDocument()
    expect(within(phone).getByText(en.aiChat.loading)).toBeInTheDocument()
    expect(within(desktop).getByText(en.aiChat.loading)).toBeInTheDocument()
  })

  it('renders starters when there are no user messages and hides them while typing or after a user message', () => {
    const firstStarter = KNOWLEDGE_TOPICS[0]!.questions[0]
    const { container, rerender } = render(<ChatWindow {...baseProps()} />)
    const [phone, desktop] = Array.from(container.children) as [HTMLElement, HTMLElement]

    expect(within(phone).getByRole('button', { name: firstStarter })).toBeInTheDocument()
    expect(within(desktop).getByRole('button', { name: firstStarter })).toBeInTheDocument()

    rerender(<ChatWindow {...baseProps()} isTyping />)
    expect(within(phone).queryByRole('button', { name: firstStarter })).not.toBeInTheDocument()
    expect(within(desktop).queryByRole('button', { name: firstStarter })).not.toBeInTheDocument()

    const userMsg: Message = { id: 'u1', role: 'user', content: 'Hi', timestamp: '10:00' }
    rerender(<ChatWindow {...baseProps()} messages={[userMsg]} />)
    expect(within(phone).queryByRole('button', { name: firstStarter })).not.toBeInTheDocument()
  })

  it('preserves streaming text, citations, tool states, keyboard Enter send, and Escape close', async () => {
    const user = userEvent.setup({ delay: null })
    const props = baseProps()
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Protein target?', timestamp: '10:00' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Aim for 1.6-2.2 g/kg.',
        timestamp: '10:01',
        mode: 'hybrid',
        toolsUsed: ['get_user_stats'],
        citations: [
          { title: 'Protein Guide', source: 'ISSN Position Stand', snippet: '1.6-2.2 g/kg' },
          { title: 'Protein and exercise', source: 'auto_issn_protein.txt', snippet: 'Per day' },
        ],
        isStreaming: true,
      },
    ]

    const { container } = render(<ChatWindow {...props} messages={messages} input="Tell me more" />)
    const [, desktop] = Array.from(container.children) as [HTMLElement, HTMLElement]

    expect(within(desktop).getByText(/Aim for 1\.6-2\.2 g\/kg\./)).toBeInTheDocument()
    expect(within(desktop).getByText(en.aiChat.modeLabel.hybrid!)).toBeInTheDocument()
    // The names of the coach's tools mean nothing to the user.
    expect(container.innerHTML).not.toContain('get_user_stats')
    expect(within(desktop).getByText(/ISSN Position Stand/)).toBeInTheDocument()
    // Nor does the file name a work is stored under.
    expect(within(desktop).getByText('Protein and exercise')).toBeInTheDocument()
    expect(container.innerHTML).not.toContain('auto_issn_protein')

    const input = within(desktop).getByRole('textbox')
    await user.click(input)
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(props.onSend).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(props.onSend).toHaveBeenCalledTimes(1)
    expect(props.onSend).toHaveBeenCalledWith('Tell me more')

    await user.keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the conversation list on Escape, not the coach under it', async () => {
    const user = userEvent.setup({ delay: null })
    const props = baseProps()
    const { container } = render(<ChatWindow {...props} />)
    await user.click(
      within(container.children[0] as HTMLElement).getByRole('button', {
        name: en.aiChat.switchSession('Session One'),
      })
    )
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('respects preventDefault on Escape and exposes no mutation controls', () => {
    const props = baseProps()
    render(<ChatWindow {...props} />)

    const prevented = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
    prevented.preventDefault()
    document.dispatchEvent(prevented)
    expect(props.onClose).not.toHaveBeenCalled()

    // Ensure the coach stays read-only: no food/workout logging or plan editing buttons.
    expect(screen.queryByRole('button', { name: /create plan|log meal/i })).not.toBeInTheDocument()
  })
})
