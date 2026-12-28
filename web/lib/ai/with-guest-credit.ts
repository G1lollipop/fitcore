import 'server-only'

import {
  chargeGuestAiCredit,
  refundGuestAiCredit,
  type GuestCreditRefusal,
} from '@/lib/auth/guest-ai-credit'
import { isTransientAiFailure } from './model'

/**
 * One AI action of a user. A guest pays for it from the demo allowance, and gets it back
 * when `ask` throws because no model answered; a model's unusable answer has used the
 * quota all the same. Throws what `ask` throws.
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
    if (noModelAnswered(error)) await refundGuestAiCredit(user.userId, user.isGuest)
    throw error
  }
}

/** Also when the provider turned the request down, which its clients report with a status. */
const noModelAnswered = (error: unknown) =>
  isTransientAiFailure(error) ||
  (error instanceof Error && 'status' in error && typeof error.status === 'number')
