import 'server-only'

import {
  chargeGuestAiCredit,
  refundGuestAiCredit,
  type GuestCreditRefusal,
} from '@/lib/auth/guest-ai-credit'
import { isProviderOut } from './model'

/**
 * One AI action of a user. A guest pays for it from the demo allowance, and gets it back
 * only when `ask` throws because the provider is out of quota or unavailable
 * (`isProviderOut`). A timeout stays charged, and so does a request that the provider turned
 * down and an answer that could not be used or stored: a guest could cause those on purpose,
 * as often as they like.
 * Throws what `ask` throws.
 *
 * Call it after any cheap checks that can still reject the request, so that a refused or
 * replayed one costs nothing.
 */
export async function withGuestAiCredit<T>(
  user: { userId: string; isGuest?: boolean },
  ask: () => Promise<T>
): Promise<{ refusal: GuestCreditRefusal; answer?: undefined } | { refusal?: undefined; answer: T }> {
  const refusal = await chargeGuestAiCredit(user.userId, user.isGuest)
  if (refusal) return { refusal }
  try {
    return { answer: await ask() }
  } catch (error) {
    if (isProviderOut(error)) await refundGuestAiCredit(user.userId, user.isGuest)
    throw error
  }
}
