import 'server-only'

import {
  chargeGuestAiCredit,
  refundGuestAiCredit,
  type GuestCreditRefusal,
} from '@/lib/auth/guest-ai-credit'
import { isTransientAiFailure } from './model'

/**
 * One AI action of a user. A guest pays for it from the demo allowance, and gets it back
 * only when `ask` throws because no model could answer right now (`isTransientAiFailure`).
 * A request that the provider turned down stays charged, and so does an answer that could
 * not be used or stored: a guest could cause those on purpose, as often as they like.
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
    if (isTransientAiFailure(error)) await refundGuestAiCredit(user.userId, user.isGuest)
    throw error
  }
}
