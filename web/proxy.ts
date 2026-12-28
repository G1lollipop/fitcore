import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { isAuthOutage } from '@/lib/auth/auth-outage'

/**
 * Routes that never require authentication.
 *   - /sign-in, /sign-up : auth screens
 *   - /auth/*            : OAuth callback (code → session exchange)
 *   - /api/*             : API routes do their own auth (see /api/ai/chat)
 */
function isPublicRoute(pathname: string): boolean {
  return (
    pathname.startsWith('/sign-in') ||
    pathname.startsWith('/sign-up') ||
    pathname.startsWith('/auth') ||
    pathname.startsWith('/api')
  )
}

function isOnboardingRoute(pathname: string): boolean {
  return pathname.startsWith('/onboarding')
}

/**
 * Per-user cache of the onboarding flag. Onboarding is one-way (once completed
 * it never reverts), so after the first confirmation we stamp the user's id
 * into this httpOnly cookie and skip the Supabase lookup on later requests.
 * Keyed by user id so a different account on the same browser re-checks rather
 * than inheriting a stale "true".
 */
const ONBOARDED_COOKIE = 'fc_onboarded'

/** `unknown` means the lookup failed, so nothing was learned about the user. */
type OnboardingStatus = 'onboarded' | 'not-onboarded' | 'unknown'

async function resolveOnboarding(
  request: NextRequest,
  response: NextResponse,
  userId: string
): Promise<OnboardingStatus> {
  if (request.cookies.get(ONBOARDED_COOKIE)?.value === userId) {
    return 'onboarded'
  }
  const status = await checkUserOnboarding(userId)
  // Only a confirmed answer may be cached: the cookie lasts a year, so caching
  // a failed lookup would let a new user skip onboarding for good.
  if (status === 'onboarded') {
    response.cookies.set(ONBOARDED_COOKIE, userId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    })
  }
  return status
}

/**
 * Headers for a direct Supabase REST call. Every key goes in `apikey`. Legacy
 * keys are JWTs and are also sent as the Bearer token; the newer `sb_secret_` /
 * `sb_publishable_` keys are not JWTs and must not be.
 */
function supabaseKeyHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` }
}

/**
 * Has the user completed onboarding? Checked via a direct PostgREST call with
 * the service-role key — this runs server-side in middleware (never shipped to
 * the browser) and is scoped to the authenticated `userId`.
 *
 * Any failure is logged and returned as `unknown`, never as an answer.
 */
async function checkUserOnboarding(userId: string): Promise<OnboardingStatus> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !serviceRoleKey) {
      console.error('[Proxy] Onboarding check skipped: Supabase URL or service key is not set')
      return 'unknown'
    }

    const response = await fetch(
      `${supabaseUrl}/rest/v1/user_settings?user_id=eq.${userId}&select=user_id`,
      { headers: supabaseKeyHeaders(serviceRoleKey) }
    )

    if (!response.ok) {
      console.error(`[Proxy] Onboarding check failed: Supabase returned HTTP ${response.status}`)
      return 'unknown'
    }

    const data: unknown = await response.json()
    if (!Array.isArray(data)) {
      console.error('[Proxy] Onboarding check failed: unexpected response body')
      return 'unknown'
    }
    return data.length > 0 ? 'onboarded' : 'not-onboarded'
  } catch (error) {
    console.error('[Proxy] Error checking onboarding status:', error)
    return 'unknown'
  }
}

export default async function proxy(request: NextRequest) {
  // Start with a passthrough response we can attach refreshed cookies to.
  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // IMPORTANT: getUser() refreshes the session and writes new cookies via
  // setAll above. Do not run logic between createServerClient and getUser().
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()

  /** A redirect that keeps the cookies set so far, such as a renewed session. */
  const redirectTo = (path: string) => {
    const redirect = NextResponse.redirect(new URL(path, request.url))
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    return redirect
  }

  const { pathname } = request.nextUrl

  if (isPublicRoute(pathname)) {
    return response
  }

  // Everything else requires a signed-in user.
  if (!user) {
    // Without an answer the page is served: it and its actions ask again themselves.
    return isAuthOutage(error) ? response : redirectTo('/sign-in')
  }

  // Onboarding gating only affects real page navigations. Server actions and
  // RSC data fetches (non-GET, e.g. the POST that loads each tab) authenticate
  // inside the action itself, so we skip the onboarding lookup + redirect for
  // them — that removes a Supabase round-trip from every tab data load.
  if (request.method !== 'GET') {
    return response
  }

  const onboarding = await resolveOnboarding(request, response, user.id)

  // A failed lookup fails open for this request only: serve the page that was
  // asked for, so an outage neither traps existing users in onboarding nor
  // bounces new users out of it. The next page load checks again.
  if (onboarding === 'unknown') {
    return response
  }

  // Unonboarded users are funneled to /onboarding (except while already there).
  if (onboarding === 'not-onboarded' && !isOnboardingRoute(pathname)) {
    return redirectTo('/onboarding')
  }

  // Onboarded users hitting /onboarding bounce home, unless re-assessing.
  if (onboarding === 'onboarded' && isOnboardingRoute(pathname)) {
    const isReassess = request.nextUrl.searchParams.get('reassess') === 'true'
    if (!isReassess) {
      return redirectTo('/')
    }
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
}
