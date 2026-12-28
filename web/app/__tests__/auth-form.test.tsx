import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/supabase/client', () => ({ createAuthBrowserClient: vi.fn() }))
vi.mock('@/app/actions/demo', () => ({
  startDemo: async () => ({ success: false, error: 'DEMO_UNAVAILABLE' }),
}))

import { AuthForm } from '../auth-form'

const page = (mode: 'sign-in' | 'sign-up', callbackFailed = false) => (
  <QueryClientProvider client={new QueryClient()}>
    <AuthForm mode={mode} callbackFailed={callbackFailed} />
  </QueryClientProvider>
)

it('says that the demo failed beside its button, not in the form for an account', async () => {
  render(page('sign-in'))
  const demo = screen.getByRole('button', { name: en.auth.tryDemo })
  await userEvent.click(demo)
  expect(await within(demo.parentElement!).findByRole('alert')).not.toBeEmptyDOMElement()
  expect(screen.getAllByRole('alert')).toHaveLength(1)
})

it('asks for the 8 characters the server wants from a new password, and leaves sign-in as it is', () => {
  const { unmount } = render(page('sign-up'))
  expect(screen.getByLabelText(en.auth.passwordLabel)).toHaveAttribute('minlength', '8')
  expect(screen.getByPlaceholderText('At least 8 characters')).toBeInTheDocument()
  unmount()
  render(page('sign-in'))
  expect(screen.getByLabelText(en.auth.passwordLabel)).toHaveAttribute('minlength', '6')
})

it('says so when Google or an email link did not sign the user in', () => {
  render(page('sign-in', true))
  expect(screen.getByRole('alert')).toHaveTextContent(en.auth.callbackFailed)
})
