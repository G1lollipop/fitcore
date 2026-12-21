'use client'

import { useCoach } from '@/components/ai-chat/coach-context'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { NAV_ITEMS } from './nav-items'

interface MobileTabBarProps {
  activeNav: string
  onNavChange: (id: string) => void
}

/**
 * Phone navigation (< md). The coach fills the space above the bar, so it reads
 * as a third page: opening it makes it the current tab, and the other two tabs
 * close it.
 */
export function MobileTabBar({ activeNav, onNavChange }: MobileTabBarProps) {
  const t = useT()
  const coach = useCoach()
  const current = coach.isOpen ? 'coach' : activeNav

  return (
    <nav
      aria-label={t.nav.main}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
    >
      <div className="flex h-(--tabbar-h)">
        {NAV_ITEMS.map(({ id, labelKey }) => {
          const on = current === id
          return (
            <button
              key={id}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => {
                if (id === 'coach') return coach.open()
                coach.close()
                onNavChange(id)
              }}
              className={cn(
                'flex flex-1 items-center justify-center text-[15px] font-semibold transition-colors',
                on ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              <span
                className={cn(
                  'border-y-[3px] border-transparent py-1',
                  on && 'border-b-foreground'
                )}
              >
                {t.nav[labelKey]}
              </span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
