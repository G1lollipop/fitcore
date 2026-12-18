import { NextResponse } from 'next/server'
import { createAuthServerClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'

/**
 * OAuth / email-confirmation callback.
 *
 * Google (and the email-confirmation link) redirect here with a `code` query
 * param. We exchange it for a session — `createAuthServerClient` writes the
 * session cookies — then bounce the user into the app. Middleware takes over
 * from there to route them to /onboarding if they haven't onboarded yet.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  // `next` comes from the URL, so only a path on this site is followed.
  const next = safeNextPath(searchParams.get('next'), origin)

  if (code) {
    const supabase = await createAuthServerClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`)
    }
    console.error('[auth/callback] exchangeCodeForSession error:', error.message)
  }

  return NextResponse.redirect(`${origin}/sign-in?error=auth`)
}
