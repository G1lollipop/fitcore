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
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden',
        'behind-workout:covered',
        // Today's panel runs on under it.
        current === 'dashboard' ? 'on-panel bg-panel' : 'bg-background'
      )}
    >
      <div className="flex h-(--tabbar-h)">
        {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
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
                'flex flex-1 flex-col items-center justify-center gap-0.5 text-[13px] leading-4 transition-colors',
                on ? 'font-bold text-foreground' : 'font-medium text-muted-foreground'
              )}
            >
              <Icon size={22} strokeWidth={on ? 2.4 : 1.8} aria-hidden />
              {t.nav[labelKey]}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
