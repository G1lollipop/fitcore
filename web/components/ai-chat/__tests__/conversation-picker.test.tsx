import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { ConversationPicker } from '../conversation-picker'
import { conversationTimeLabel } from '../utils'

const LONG = 'How should I split my protein between meals when I train late in the evening…'
const conversations = [
  { conversationId: 'c1', title: LONG, lastAt: '2024-12-18T20:30:00Z' },
  { conversationId: 'c2', title: '怎么练背？', lastAt: '2024-07-02T03:00:00Z' },
  { conversationId: 'c3', title: null, lastAt: '2024-07-01T17:00:00Z' },
]

async function setup() {
  const onSwitch = vi.fn()
  const user = userEvent.setup({ delay: null })
  render(
    <ConversationPicker
      conversationId="c1"
      conversations={conversations}
      disabled={false}
      onSwitch={onSwitch}
    />
  )
  const trigger = screen.getByRole('button', { name: en.aiChat.switchSession(LONG) })
  await user.click(trigger)
  const dialog = screen.getByRole('dialog', { name: en.aiChat.conversations })
  return { onSwitch, user, trigger, rows: within(dialog).getAllByRole('listitem'), dialog }
}

describe('ConversationPicker', () => {
  it('lists every title in full, with the date as secondary text', async () => {
    const { rows, trigger } = await setup()
    expect(rows.map((r) => r.textContent)).toEqual([
      `${LONG} Dec 18, 2024, 2:30 pm`,
      '怎么练背？ Jul 1, 2024, 10 pm',
      `${en.aiChat.untitled} Jul 1, 2024, 12 pm`,
    ])
    // The header cuts it to one line but keeps the whole title reachable.
    expect(trigger).toHaveAttribute('title', LONG)
    expect(within(trigger).getByText(LONG)).toHaveClass('truncate')
    expect(within(rows[0]).getByText(LONG)).not.toHaveClass('truncate')
  })

  it('marks the current conversation and only closes when it is picked', async () => {
    const { rows, user, onSwitch } = await setup()
    const current = within(rows[0]).getByRole('button')
    expect(current).toHaveAttribute('aria-current', 'true')
    expect(within(rows[1]).getByRole('button')).not.toHaveAttribute('aria-current')
    await user.click(current)
    expect(onSwitch).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('switches to the picked conversation and closes', async () => {
    const { rows, user, onSwitch } = await setup()
    await user.click(within(rows[1]).getByRole('button'))
    expect(onSwitch).toHaveBeenCalledExactlyOnceWith('c2')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves the year out for this year', () => {
    const year = new Date().getFullYear()
    expect(conversationTimeLabel(`${year}-06-15T17:05:00Z`, 'en-US')).toBe('Jun 15, 12:05 pm')
    expect(conversationTimeLabel('', 'en-US')).toBe('')
  })
})
