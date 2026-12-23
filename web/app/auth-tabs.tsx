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
        'flex h-11 items-center rounded-2xl px-4 text-[15px] font-semibold transition-colors max-[359px]:px-3',
        active === tab
          ? 'bg-secondary text-foreground'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      {label}
    </Link>
  )
  return (
    <header className="flex h-14 shrink-0 items-center justify-between md:h-16">
      <span className="font-display text-xl font-bold">FitCore</span>
      <nav className="-mr-2 flex gap-1 md:mr-0">
        {link('sign-in', '/sign-in', t.auth.signIn)}
        {link('sign-up', '/sign-up', t.auth.signUp)}
      </nav>
    </header>
  )
}
