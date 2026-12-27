import { ActionError } from '@/lib/errors';
import { createAuthServerClient } from '@/lib/supabase/server';
import { isAuthOutage } from './auth-outage';

/**
 * Server-only auth guard for Server Actions.
 *
 * Returns the Supabase-authenticated user id (a UUID), deriving it from the
 * request session cookie rather than trusting a client-supplied value. Throws
 * `UNAUTHORIZED` when there is no signed-in user so callers can map it to a
 * uniform failure response, and `AUTH_UNAVAILABLE` when Supabase Auth gave no answer.
 *
 * `getUser()` revalidates the JWT against Supabase Auth on each call, so the
 * returned id is trustworthy. Never accept `userId` from the client and pass it
 * to the database — always resolve identity here.
 */
export async function requireUserId(): Promise<string> {
  return (await requireUser()).id;
}

/**
 * Like {@link requireUserId}, but also says whether the session is a guest
 * ("Try the demo") account: a Supabase anonymous sign-in. Guests get a small AI
 * allowance (see `lib/auth/guest-ai-credit.ts`).
 */
export async function requireUser(): Promise<{ id: string; isGuest: boolean }> {
  const supabase = await createAuthServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (!user) {
    throw new Error(isAuthOutage(error) ? ActionError.AUTH_UNAVAILABLE : ActionError.UNAUTHORIZED);
  }
  return { id: user.id, isGuest: user.is_anonymous === true };
}

const isUnavailable = (error: unknown) =>
  error instanceof Error && error.message === ActionError.AUTH_UNAVAILABLE;

/**
 * Auth template for "result-shaped" Server Actions (those returning
 * `{ success: boolean; error?: string }`).
 *
 * Usage:
 *   const a = await authedUserId();
 *   if (!a.ok) return a.result;        // -> { success: false, error: 'UNAUTHORIZED' }
 *   const userId = a.userId;
 *
 * Centralizes the previously duplicated try/catch boilerplate while keeping
 * each action's public return shape unchanged.
 */
export async function authedUserId(): Promise<
  | { ok: true; userId: string; isGuest: boolean }
  | { ok: false; result: { success: false; error: string } }
> {
  try {
    const user = await requireUser();
    return { ok: true, userId: user.id, isGuest: user.isGuest };
  } catch (error) {
    return {
      ok: false,
      result: {
        success: false,
        error: isUnavailable(error) ? ActionError.AUTH_UNAVAILABLE : ActionError.UNAUTHORIZED,
      },
    };
  }
}

/**
 * Auth template for "getter" Server Actions that degrade to a default value
 * (null / [] / defaults) when there is no signed-in user.
 *
 * Usage:
 *   const userId = await getUserIdOrNull();
 *   if (!userId) return <default>;
 */
export async function getUserIdOrNull(): Promise<string | null> {
  try {
    return await requireUserId();
  } catch {
    return null;
  }
}

/**
 * {@link requireUser} for callers that handle "not signed in" themselves. When Supabase Auth
 * gave no answer it still throws: a guest must not be taken for someone with an account.
 */
export async function getUserOrNull(): Promise<{ id: string; isGuest: boolean } | null> {
  try {
    return await requireUser();
  } catch (error) {
    if (isUnavailable(error)) throw error;
    return null;
  }
}

/**
 * The signed-in user for a page, or `null` for the sign-in screen. When Supabase Auth gives
 * no answer it throws, so that the error page offers Try again.
 */
export async function pageUser() {
  const supabase = await createAuthServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (isAuthOutage(error)) throw new Error(ActionError.AUTH_UNAVAILABLE);
  return data.user;
}
