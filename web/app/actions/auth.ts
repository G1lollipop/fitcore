'use server'

import { redirect } from 'next/navigation'
import { ActionError } from '@/lib/errors'
import { createAuthServerClient } from '@/lib/supabase/server'

/**
 * Sign the current user out and send them to the sign-in screen.
 *
 * Runs as a Server Action so the auth cookies are cleared server-side via the
 * SSR client before the redirect. When Supabase cannot be told, this device is still
 * signed out.
 */
export async function signOut() {
  if (await endSession()) {
    const supabase = await createAuthServerClient()
    await supabase.auth.signOut({ scope: 'local' })
  }
  redirect('/sign-in')
}

/**
 * The way from the demo to an account of one's own: a guest is signed in, so that ends first.
 * The page opens sign-up only after a success, never while still signed in as the guest.
 */
export async function signUpFromDemo(): Promise<{ success: true } | { success: false; error: string }> {
  const error = await endSession()
  if (!error) return { success: true }
  console.error('[signUpFromDemo] Sign-out failed:', error.message)
  return { success: false, error: ActionError.SIGN_OUT_FAILED }
}

async function endSession() {
  const supabase = await createAuthServerClient()
  return (await supabase.auth.signOut()).error
}
