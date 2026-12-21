'use client'

import { memo } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { NAV_ITEMS } from './nav-items'
import { AccountMenu } from './account-menu'

interface MobileTabBarProps {
  activeNav: string
  onNavChange: (id: string) => void
  userName: string
}

/**
 * Floating pill bottom-tab bar (mobile, < md). Sits 1rem above the screen
 * edge with a frosted-glass effect — feels closer to a native iOS tab bar
 * than the previous full-width strip.
 *
 * The account avatar (`AccountMenu`) is rendered inline as the leftmost
 * element inside the pill, followed by a thin divider, so the bottom chrome is
 * one clean centered cluster that never overlaps card content. The pill now
 * uses `overflow-hidden` for clean rounded corners because the avatar opens
 * the Settings sheet instead of an escaping dropdown.
 *
 * Active tab gets a solid primary pill; inactive tabs are muted but keep their
 * label. Memoized
 * tab items so toggling the active id only re-renders two items.
 */
export function MobileTabBar({ activeNav, onNavChange, userName }: MobileTabBarProps) {
  const t = useT()
  return (
    <nav
      aria-label={t.sidebar.mainNav}
      className="md:hidden fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-40"
    >
      <div className="glass-strong flex items-center gap-1 overflow-hidden rounded-full p-1.5">
        <AccountMenu userName={userName} />
        <span className="mx-0.5 h-5 w-px bg-border/60" />
        {NAV_ITEMS.map((item) => (
          <TabItem
            key={item.id}
            id={item.id}
            label={t.nav[item.shortLabelKey]}
            icon={item.icon}
            isActive={activeNav === item.id}
            onClick={onNavChange}
          />
        ))}
      </div>
    </nav>
  )
}

interface TabItemProps {
  id: string
  label: string
  icon: LucideIcon
  isActive: boolean
  onClick: (id: string) => void
}

const TabItem = memo(function TabItem({
  id,
  label,
  icon: Icon,
  isActive,
  onClick,
}: TabItemProps) {
  return (
    <button
      type="button"
      onClick={() => onClick(id)}
      aria-current={isActive ? 'page' : undefined}
      aria-label={label}
      className={cn(
        // 44px tall: the minimum comfortable tap target on the primary nav.
        'flex min-h-11 items-center gap-1.5 rounded-full px-4 text-xs font-medium leading-none transition-colors',
        isActive
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      <Icon size={18} strokeWidth={isActive ? 2.25 : 2} className="shrink-0" />
      <span>{label}</span>
    </button>
  )
})
