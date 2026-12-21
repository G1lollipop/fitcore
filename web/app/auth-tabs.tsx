'use client'

import Link from 'next/link'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

/**
 * The bar above both auth pages: the wordmark and the two links. The pages are
 * server components, so this is a small client island.
 */
export function AuthTabs({ active }: { active: 'sign-in' | 'sign-up' }) {
  const t = useT()
  const link = (tab: typeof active, href: string, label: string) => (
    <Link
      href={href}
      aria-current={active === tab ? 'page' : undefined}
      className={cn(
        'flex h-full items-center border-b-[3px] text-[15px] font-semibold transition-colors',
        active === tab
          ? 'border-foreground text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      )}
    >
      {label}
    </Link>
  )
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border md:h-16">
      <span className="font-display text-xl font-black">FitCore</span>
      <nav className="-mb-px flex h-full gap-6">
        {link('sign-in', '/sign-in', t.auth.signIn)}
        {link('sign-up', '/sign-up', t.auth.signUp)}
      </nav>
    </header>
  )
}
