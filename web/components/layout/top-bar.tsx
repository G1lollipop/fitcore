'use client'

import { useCoach } from '@/components/ai-chat/coach-context'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { AccountMenu } from './account-menu'
import { NAV_ITEMS } from './nav-items'

interface TopBarProps {
  activeNav: string
  onNavChange: (id: string) => void
  userName: string
}

/**
 * Wordmark and account at every width; from md up also the navigation, which
 * phones get from the tab bar instead. The coach opens beside the page here, so
 * it is a toggle and Today or Record stays the current page.
 */
export function TopBar({ activeNav, onNavChange, userName }: TopBarProps) {
  const t = useT()
  const coach = useCoach()

  return (
    <header className="sticky top-0 z-30 border-border bg-background pt-[env(safe-area-inset-top)] md:border-b">
      <div className="mx-auto flex h-(--topbar-h) w-full max-w-6xl items-center gap-10 px-4 md:h-16 md:px-8">
        <span className="font-display text-xl font-black text-foreground">FitCore</span>

        <nav aria-label={t.nav.main} className="hidden h-full flex-1 gap-6 md:flex">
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
                  if (!isCoach) onNavChange(id)
                  else if (coach.isOpen) coach.close()
                  else coach.open()
                }}
                className={cn(
                  'h-full min-w-11 border-y-[3px] border-transparent text-base font-semibold transition-colors',
                  on
                    ? 'border-b-foreground text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t.nav[labelKey]}
              </button>
            )
          })}
        </nav>

        <div className="ml-auto">
          <AccountMenu userName={userName} />
        </div>
      </div>
    </header>
  )
}
