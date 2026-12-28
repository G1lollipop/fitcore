'use client'

import type { ReactNode } from 'react'
import { coachFitsBeside, useCoach } from '@/components/ai-chat/coach-context'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { AccountMenu } from './account-menu'
import { NAV_ITEMS } from './nav-items'

interface TopBarProps {
  activeNav: string
  onNavChange: (id: string) => void
  userName: string
  /** On phones, in place of the wordmark. */
  phoneTitle?: ReactNode
}

/**
 * Wordmark (on phones Today has its date there) and account at every width; from md up also the navigation, which
 * phones get from the tab bar instead. The coach is a toggle here, and Today or
 * Record stays the current page: with room for both it opens beside that.
 */
export function TopBar({ activeNav, onNavChange, userName, phoneTitle }: TopBarProps) {
  const t = useT()
  const coach = useCoach()
  // The coach takes the page's place on phones, and with it the title's.
  const title = coach.isOpen ? null : phoneTitle

  return (
    <header className="behind-workout:covered sticky top-0 z-30 bg-background pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-(--topbar-h) w-full max-w-6xl items-center gap-3 px-4 md:gap-10 md:h-16 md:px-8">
        <span
          className={cn('font-display text-xl font-bold text-foreground', title && 'max-md:hidden')}
        >
          FitCore
        </span>
        {title && <div className="min-w-0 flex-1 md:hidden">{title}</div>}

        <nav aria-label={t.nav.main} className="hidden flex-1 gap-1 md:flex">
          {NAV_ITEMS.map(({ id, labelKey }) => {
            const isCoach = id === 'coach'
            const on = isCoach ? coach.isOpen : activeNav === id
            return (
              <button
                key={id}
                type="button"
                aria-current={!isCoach && on ? 'page' : undefined}
                aria-expanded={isCoach ? on : undefined}
                onClick={() => {
                  if (!isCoach) {
                    // In a smaller window the coach is in the page's place.
                    if (!coachFitsBeside()) coach.close()
                    onNavChange(id)
                  } else if (coach.isOpen) coach.close()
                  else coach.open()
                }}
                className={cn(
                  'h-11 rounded-lg px-4 text-base font-semibold transition-colors',
                  on
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t.nav[labelKey]}
              </button>
            )
          })}
        </nav>

        <div className="ml-auto shrink-0">
          <AccountMenu userName={userName} />
        </div>
      </div>
    </header>
  )
}
