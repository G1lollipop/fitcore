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

it('says that the demo failed beside its button, not in the form for an account', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthForm mode="sign-in" />
    </QueryClientProvider>
  )
  const demo = screen.getByRole('button', { name: en.auth.tryDemo })
  await userEvent.click(demo)
  expect(await within(demo.parentElement!).findByRole('alert')).not.toBeEmptyDOMElement()
  expect(screen.getAllByRole('alert')).toHaveLength(1)
})
