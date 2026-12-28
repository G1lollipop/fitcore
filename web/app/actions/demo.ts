'use server'

import { createAuthServerClient } from '@/lib/supabase/server'
import { supabase } from '@/lib/supabaseClient'
import { seedGuestDemo } from '@/lib/demo/seed-guest'
import { ActionError } from '@/lib/errors'
import { isAuthOutage } from '@/lib/auth/auth-outage'
import { getUserOrNull } from '@/lib/auth/require-user'
import { GUEST_AI_DAILY_LIMIT, GUEST_AI_LIMIT } from '@/lib/auth/guest-ai-credit'

const DAY_MS = 24 * 60 * 60 * 1000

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
    error: authError,
  } = await auth.auth.getUser()
  // Someone may well be signed in: a new guest would take the place of their session.
  if (isAuthOutage(authError)) return { success: false, error: ActionError.DEMO_UNAVAILABLE }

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

  const { data: settings, error: readError } = isNew
    ? { data: null, error: null }
    : await supabase.from('user_settings').select('user_id').eq('user_id', userId).maybeSingle()
  // Seeding clears the account first, so a failed read must never look like one without data.
  if (readError) {
    console.error('[startDemo] settings lookup failed:', readError.message)
    return { success: false, error: ActionError.DEMO_UNAVAILABLE }
  }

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

export type DemoStatus =
  | { isGuest: false }
  | {
      isGuest: true
      /**
       * What the guest has left of their own allowance. `used-up`: the allowance all guests
       * share is gone, so theirs is of no use now; how much others used is never sent.
       * `null`: could not be read.
       */
      ai: { left: number; limit: number } | 'used-up' | null
    }

/**
 * Whether the signed-in user is a demo guest and, if so, whether AI still works
 * for them, by the same two limits as `consume_guest_ai_credit`. Settings shows
 * it, and warns a guest that signing out ends the demo account.
 */
export async function getDemoStatus(): Promise<DemoStatus> {
  const user = await getUserOrNull()
  if (!user?.isGuest) return { isGuest: false }
  const usage = () => supabase.from('guest_ai_usage').select('id', { count: 'exact', head: true })
  const [own, shared] = await Promise.all([
    usage().eq('user_id', user.id),
    usage().gt('used_at', new Date(Date.now() - DAY_MS).toISOString()),
  ])
  const error = own.error ?? shared.error
  if (error || own.count === null || shared.count === null) {
    console.error('[getDemoStatus] usage lookup failed:', error?.message)
    return { isGuest: true, ai: null }
  }
  const left = Math.max(0, GUEST_AI_LIMIT - own.count)
  if (left > 0 && shared.count >= GUEST_AI_DAILY_LIMIT) return { isGuest: true, ai: 'used-up' }
  return { isGuest: true, ai: { left, limit: GUEST_AI_LIMIT } }
}
