'use server'

import { redirect } from 'next/navigation'
import { createAuthServerClient } from '@/lib/supabase/server'

/**
 * Sign the current user out and send them to the sign-in screen.
 *
 * Runs as a Server Action so the auth cookies are cleared server-side via the
 * SSR client before the redirect.
 */
export async function signOut() {
  await endSession()
  redirect('/sign-in')
}

/** The way from the demo to an account of one's own: a guest is signed in, so that ends first. */
export async function signUpFromDemo() {
  await endSession()
  redirect('/sign-up')
}

async function endSession() {
  const supabase = await createAuthServerClient()
  await supabase.auth.signOut()
}
