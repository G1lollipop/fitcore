import 'server-only';

import { supabase } from '@/lib/supabaseClient';
import { ActionError } from '@/lib/errors';

/**
 * AI allowance for guest ("Try the demo") accounts.
 *
 * The app's Gemini key is on the free tier, so a few curious visitors could
 * otherwise use up the day's quota for everyone. Each guest may start
 * `GUEST_AI_LIMIT` AI actions in total, and all guests together at most
 * `GUEST_AI_DAILY_LIMIT` in any 24 hours. Signed-up users are never limited.
 * Both limits can be changed with the environment variables of the same name.
 */
export const GUEST_AI_LIMIT = readLimit(process.env.GUEST_AI_LIMIT, 5);
export const GUEST_AI_DAILY_LIMIT = readLimit(process.env.GUEST_AI_DAILY_LIMIT, 25);

function readLimit(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : fallback;
}

export type GuestCreditRefusal =
  | typeof ActionError.DEMO_LIMIT_REACHED
  | typeof ActionError.DEMO_DAILY_LIMIT;

/**
 * Charges one AI action to a guest. Returns `null` when the action may go
 * ahead (always, for signed-up users), or the error code to return instead.
 *
 * Call it right before the first model call, after any cheap checks that can
 * still reject the request, so a refused or replayed request costs nothing.
 * If the allowance cannot be checked the guest is refused (fails closed): the
 * point is to protect the shared quota.
 */
export async function chargeGuestAiCredit(
  userId: string,
  isGuest: boolean | undefined
): Promise<GuestCreditRefusal | null> {
  if (!isGuest) return null;

  const { data, error } = await supabase.rpc('consume_guest_ai_credit', {
    p_user_id: userId,
    p_guest_limit: GUEST_AI_LIMIT,
    p_daily_limit: GUEST_AI_DAILY_LIMIT,
  });

  if (error) {
    console.error('[guestAiCredit] could not check the guest allowance:', error.message);
    return ActionError.DEMO_DAILY_LIMIT;
  }
  if (data === 'ok') return null;
  if (data === 'guest_limit') return ActionError.DEMO_LIMIT_REACHED;
  return ActionError.DEMO_DAILY_LIMIT;
}

/**
 * Gives back the guest's most recent AI action when the provider was out of
 * quota or unavailable, so a busy day there does not use up a visitor's
 * allowance. Nothing else is given back (`isProviderOut` in lib/ai/models/model.ts).
 * No-op for signed-up users. Best-effort: a failed refund only costs the guest
 * one action.
 */
export async function refundGuestAiCredit(
  userId: string,
  isGuest: boolean | undefined
): Promise<void> {
  if (!isGuest) return;
  // Two actions that fail at once find the same row, and only one of them deletes it. The
  // other looks again: every round that deletes nothing means another refund took a row.
  for (let i = 0; i < GUEST_AI_LIMIT; i++) {
    const { data, error } = await supabase
      .from('guest_ai_usage')
      .select('id')
      .eq('user_id', userId)
      .order('used_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) {
      if (error) console.error('[guestAiCredit] refund lookup failed:', error.message);
      return;
    }
    const { data: deleted, error: deleteError } = await supabase
      .from('guest_ai_usage')
      .delete()
      .eq('id', data.id)
      .select('id');
    if (deleteError) console.error('[guestAiCredit] refund failed:', deleteError.message);
    if (deleteError || deleted.length > 0) return;
  }
}
