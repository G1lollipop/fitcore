import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { COACH_MESSAGE_MAX_LENGTH } from '@/lib/ai/coach-limits'
import { ChatInput } from '../chat-input'

const renderInput = (input: string) => {
  const onSend = vi.fn()
  render(<ChatInput input={input} setInput={() => {}} onSend={onSend} isTyping={false} placeholder="Ask" />)
  return onSend
}

it('shows one "not medical advice" line, tied to the question box', () => {
  renderInput('')
  expect(screen.getAllByText('General guidance, not medical advice.')).toHaveLength(1)
  expect(screen.getByRole('textbox')).toHaveAccessibleDescription('General guidance, not medical advice.')
})

it('says a question is too long and does not send it, without cutting the text', async () => {
  const text = 'a'.repeat(COACH_MESSAGE_MAX_LENGTH + 1)
  const onSend = renderInput(text)
  expect(screen.getByText('Too long: 2,001 of 2,000 characters.')).toBeInTheDocument()
  expect(screen.getByRole('textbox')).toHaveValue(text)
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox'), '{Enter}')
  expect(onSend).not.toHaveBeenCalled()
})

it('sends a question at the limit', async () => {
  const onSend = renderInput('a'.repeat(COACH_MESSAGE_MAX_LENGTH))
  await userEvent.type(screen.getByRole('textbox'), '{Enter}')
  expect(onSend).toHaveBeenCalledOnce()
})
