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

const mocks = vi.hoisted(() => ({ signUp: vi.fn(), push: vi.fn(), toast: vi.fn(), guest: true }))
vi.mock('@/app/actions/auth', () => ({ signOut: vi.fn(), signUpFromDemo: mocks.signUp }))
vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))
vi.mock('@/app/actions/demo', () => ({
  getDemoStatus: async () => (mocks.guest ? { isGuest: true, ai: 'used-up' } : { isGuest: false }),
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => null }))
vi.mock('@/app/actions/settings', () => ({ updateUserSettings: vi.fn() }))
vi.mock('@/hooks/use-undo-log', () => ({ useUndoLog: () => vi.fn() }))
vi.mock('@/lib/queries/log-changes', () => ({ useLogChanges: () => ({}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))

const show = (page: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>)
const button = () => screen.queryByRole('button', { name: en.demo.signUp })

beforeEach(() => {
  mocks.signUp.mockReset().mockResolvedValue({ success: true })
  mocks.push.mockReset()
  mocks.toast.mockReset()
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
    expect(mocks.push.mock.calls).toEqual(agreed ? [['/sign-up']] : [])
  }
)

it('stays, says so and can try again when the guest could not be signed out', async () => {
  vi.stubGlobal('confirm', () => true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.signUp.mockResolvedValueOnce({ success: false, error: 'SIGN_OUT_FAILED' })
  mocks.signUp.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  show(<DemoSignUp />)
  for (const description of [en.errors.SIGN_OUT_FAILED, en.errors.NO_ANSWER]) {
    await userEvent.click(button()!)
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: en.demo.leaveFailed, description })
    )
    expect(mocks.push).not.toHaveBeenCalled()
  }
  await userEvent.click(button()!)
  expect(mocks.push).toHaveBeenCalledWith('/sign-up')
})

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
