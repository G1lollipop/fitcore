import { expect, it, vi } from 'vitest'
import { signUpFromDemo } from '../auth'

const steps = vi.hoisted(() => [] as string[])
vi.mock('@/lib/supabase/server', () => ({
  createAuthServerClient: async () => ({
    auth: { signOut: async () => void steps.push('signed out') },
  }),
}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => void steps.push(to) }))

it('ends the demo before it opens the page to sign up', async () => {
  await signUpFromDemo()
  // Signed in, the page to sign up would lead straight back to Today.
  expect(steps).toEqual(['signed out', '/sign-up'])
})
