import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DayLog, FailedSentence } from '@/hooks/use-day-log'
import { DayLogBar } from '@/components/history/day-log-bar'
import { ChatMessage } from '@/components/ai-chat/chat-message'
import { SettingsSheet } from '@/components/settings/settings-sheet'
import { en } from '@/lib/i18n/dictionaries/en'
import { DemoSignUp } from '../sign-up'

const mocks = vi.hoisted(() => ({ signUp: vi.fn(), guest: true }))
vi.mock('@/app/actions/auth', () => ({ signOut: vi.fn(), signUpFromDemo: mocks.signUp }))
vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))
vi.mock('@/app/actions/demo', () => ({
  getDemoStatus: async () => (mocks.guest ? { isGuest: true, ai: 'used-up' } : { isGuest: false }),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/app/actions/settings', () => ({ updateUserSettings: vi.fn() }))
vi.mock('@/hooks/use-undo-log', () => ({ useUndoLog: () => vi.fn() }))
vi.mock('@/lib/queries/log-changes', () => ({ useLogChanges: () => ({}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))

const show = (page: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>)
const button = () => screen.queryByRole('button', { name: en.demo.signUp })

beforeEach(() => {
  mocks.signUp.mockReset()
  mocks.guest = true
})

it.each([true, false])(
  'says first that nothing moves over, and then leaves: %s',
  async (agreed) => {
    const confirm = vi.fn(() => agreed)
    vi.stubGlobal('confirm', confirm)
    show(<DemoSignUp />)
    await userEvent.click(button()!)
    expect(confirm).toHaveBeenCalledWith(en.demo.leave)
    expect(en.demo.leave).toContain('does not move')
    expect(mocks.signUp).toHaveBeenCalledTimes(agreed ? 1 : 0)
  }
)

describe('where a guest is told that the AI actions are used up', () => {
  it('is offered in Settings, to guests only', async () => {
    const { unmount } = show(<SettingsSheet open onOpenChange={vi.fn()} />)
    await waitFor(() => expect(button()).toBeInTheDocument())
    unmount()
    mocks.guest = false
    show(<SettingsSheet open onOpenChange={vi.fn()} />)
    expect(await screen.findByText(en.settings.signOut)).toBeInTheDocument()
    expect(button()).toBeNull()
  })

  it('is offered under the answer of the coach', () => {
    const msg = { id: '1', role: 'assistant' as const, content: 'Used up', timestamp: '' }
    const { rerender } = render(<ChatMessage msg={msg} />)
    expect(button()).toBeNull()
    rerender(<ChatMessage msg={{ ...msg, demoOver: true }} />)
    expect(button()).toBeInTheDocument()
  })

  it.each([true, false])('takes the place of Retry in Record: %s', (demoOver) => {
    const failure: FailedSentence = {
      sentence: 'soup',
      reason: 'Used up',
      requestId: 'r1',
      demoOver,
    }
    const dayLog = {
      text: '',
      time: '12:00',
      problem: null,
      failed: [failure],
      busy: false,
    } as unknown as DayLog
    show(
      <DayLogBar date="2026-12-20" dayLog={dayLog} entries={[]} onUndone={vi.fn()}>
        {null}
      </DayLogBar>
    )
    expect(!!button()).toBe(demoOver)
    const retry = screen.queryByRole('button', { name: new RegExp(en.logForm.quick.retry, 'i') })
    expect(!!retry).toBe(!demoOver)
  })
})
