'use client'

import Link from 'next/link'
import { useT } from '@/lib/i18n/provider'

/**
 * Sign in / Sign up tab switcher shared by the auth pages. Pre-login pages are
 * server components, so this small client island renders the two tab links.
 */
export function AuthTabs({ active }: { active: 'sign-in' | 'sign-up' }) {
  const t = useT()
  return (
    // In the page flow: positioned over it, the tabs covered the card's logo on
    // small and landscape phones.
    <div className="flex shrink-0 justify-end">
      <div className="flex items-center gap-1">
        <Link
          href="/sign-in"
          className={
            active === 'sign-in'
              ? 'flex h-10 items-center px-4 text-sm font-semibold text-foreground shadow-[inset_0_-2px_var(--foreground)]'
              : 'flex h-10 items-center px-4 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors'
          }
        >
          {t.auth.signIn}
        </Link>
        <Link
          href="/sign-up"
          className={
            active === 'sign-up'
              ? 'flex h-10 items-center px-4 text-sm font-semibold text-foreground shadow-[inset_0_-2px_var(--foreground)]'
              : 'flex h-10 items-center px-4 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors'
          }
        >
          {t.auth.signUp}
        </Link>
      </div>
    </div>
  )
}
