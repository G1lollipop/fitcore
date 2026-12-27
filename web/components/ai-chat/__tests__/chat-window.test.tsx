import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { ChatWindow } from '../chat-window'
import type { Message } from '../types'

vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))

const message = (id: string): Message => ({
  id,
  role: 'assistant',
  content: `Message ${id}`,
  timestamp: '10:00',
})

const props: ComponentProps<typeof ChatWindow> = {
  conversationId: 'c1',
  sessionOptions: [],
  isLoadingHistory: false,
  messages: [message('1')],
  isTyping: false,
  input: '',
  setInput: () => {},
  onClose: () => {},
  onSwitchConversation: () => {},
  onStartNewChat: () => {},
  onClearHistory: () => {},
  onSend: () => {},
  onStop: () => {},
  onRetry: () => {},
}

// jsdom has no layout, so it doesn't implement scrolling: record the targets.
let scrolled: Element[] = []
beforeEach(() => {
  scrolled = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
})
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

it('scrolls to a new message', () => {
  const { rerender } = render(<ChatWindow {...props} />)
  scrolled = []
  rerender(<ChatWindow {...props} messages={[message('1'), message('2')]} />)
  expect(scrolled).toHaveLength(1)
})

it('cannot clear the conversation while an answer is written, which would be saved after it', () => {
  const clear = () => screen.getByRole('button', { name: en.aiChat.clearSession })
  const { rerender } = render(<ChatWindow {...props} />)
  expect(clear()).toBeEnabled()
  rerender(<ChatWindow {...props} isTyping />)
  expect(clear()).toBeDisabled()
})
