'use server'

import { createAuthServerClient } from '@/lib/supabase/server'
import { supabase } from '@/lib/supabaseClient'
import { seedGuestDemo } from '@/lib/demo/seed-guest'
import { ActionError } from '@/lib/errors'
import { getUserOrNull } from '@/lib/auth/require-user'
import { GUEST_AI_LIMIT } from '@/lib/auth/guest-ai-credit'

/**
 * "Try the demo": signs the visitor in as a guest (a Supabase anonymous
 * account, no email or password) with three weeks of sample data, then opens the
 * app (the caller navigates on success). Guests get a small AI allowance (lib/auth/guest-ai-credit.ts) and are
 * deleted after three days (the `delete-expired-guests` database job).
 *
 * A visitor who is already a guest keeps their account (re-seeded only if the
 * earlier seeding never finished); a signed-up user is left as is.
 * Supabase rate-limits anonymous sign-ins per IP address.
 */
export async function startDemo(): Promise<{ success: true } | { success: false; error: string }> {
  const auth = await createAuthServerClient()
  const {
    data: { user: existing },
  } = await auth.auth.getUser()

  if (existing && !existing.is_anonymous) {
    return { success: true }
  }

  // Whether the account was made by this very tap, and so has no rows at all.
  const isNew = !existing
  let userId = existing?.id
  if (!userId) {
    const { data, error } = await auth.auth.signInAnonymously()
    if (error || !data.user) {
      console.error('[startDemo] anonymous sign-in failed:', error?.message)
      return { success: false, error: ActionError.DEMO_UNAVAILABLE }
    }
    userId = data.user.id
  }

  const { data: settings } = isNew
    ? { data: null }
    : await supabase.from('user_settings').select('user_id').eq('user_id', userId).maybeSingle()

  if (!settings) {
    try {
      await seedGuestDemo(userId, isNew)
    } catch (error) {
      console.error('[startDemo] seeding failed:', error)
      return { success: false, error: ActionError.DEMO_UNAVAILABLE }
    }
  }

  return { success: true }
}

export type DemoStatus = { isGuest: false } | { isGuest: true; aiLeft: number; aiLimit: number }

/**
 * Whether the signed-in user is a demo guest and, if so, how many AI actions
 * their allowance has left (the shared daily cap for all guests can still
 * refuse one earlier). Settings shows it, and warns a guest that signing out
 * ends the demo account.
 */
export async function getDemoStatus(): Promise<DemoStatus> {
  const user = await getUserOrNull()
  if (!user?.isGuest) return { isGuest: false }
  const { count, error } = await supabase
    .from('guest_ai_usage')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
  if (error) console.error('[getDemoStatus] usage lookup failed:', error.message)
  const used = count ?? 0
  return { isGuest: true, aiLeft: Math.max(0, GUEST_AI_LIMIT - used), aiLimit: GUEST_AI_LIMIT }
}
