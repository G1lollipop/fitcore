import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { COACH_MESSAGE_MAX_LENGTH } from '@/lib/ai/coach-limits'
import { ChatInput } from '../chat-input'

const renderInput = (input: string) => {
  const onSend = vi.fn()
  render(
    <ChatInput input={input} setInput={() => {}} onSend={onSend} onStop={() => {}} isTyping={false} placeholder="Ask" />
  )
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

it('turns Send into Stop while an answer is on its way', async () => {
  const onSend = vi.fn()
  const onStop = vi.fn()
  render(<ChatInput input="" setInput={() => {}} onSend={onSend} onStop={onStop} isTyping placeholder="Ask" />)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(onStop).toHaveBeenCalledOnce()
  expect(onSend).not.toHaveBeenCalled()
})

it('does not stop the answer with the second click of a double-click on Send', async () => {
  const onStop = vi.fn()
  function Box() {
    const [isTyping, setIsTyping] = useState(false)
    return (
      <ChatInput
        input="Hi"
        setInput={() => {}}
        onSend={() => setIsTyping(true)}
        onStop={onStop}
        isTyping={isTyping}
        placeholder="Ask"
      />
    )
  }
  render(<Box />)
  await userEvent.dblClick(screen.getByRole('button', { name: 'Send' }))
  expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  expect(onStop).not.toHaveBeenCalled()
})

it.each([
  ['says it is composing', { isComposing: true }],
  // Safari ends the composition before it reports the key.
  ['only sends key code 229', { keyCode: 229 }],
])('does not send on the Enter that chooses a word when the browser %s', (_, key) => {
  const onSend = renderInput('蛋白质要吃多少')
  // Not prevented either: the input method needs the key.
  expect(fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ...key })).toBe(true)
  expect(onSend).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', keyCode: 13 })
  expect(onSend).toHaveBeenCalledOnce()
})
