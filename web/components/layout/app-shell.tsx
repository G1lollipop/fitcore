'use client'

import type { ReactNode } from 'react'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { CoachProvider } from '@/components/ai-chat/coach-context'
import { MealPhotoProvider } from '@/components/log-form/meal-photo-context'
import { QuickLogProvider } from '@/components/log-form/quick-log-provider'
import { SettingsProvider } from '@/components/settings/settings-context'
import { MobileTabBar } from './mobile-tab-bar'
import { TopBar } from './top-bar'

interface AppShellProps {
  activeNav: string
  onNavChange: (id: string) => void
  userName: string
  children: ReactNode
  /** Optional overlay slot (the coach panel and the meal-photo dialog). */
  overlay?: ReactNode
  /** Auth'd user id, passed down to the ⌘K command bar. */
  userId?: string
  /** Fired after a successful quick-log submission so the page can refetch. */
  onQuickLogged?: () => void
  /** Receives what the ⌘K bar saved, so Today can show it for checking. */
  onQuickLogSaved?: (text: string, items: QuickLogResult[]) => void
  /** Fired after profile/goals are saved in Settings so the page can refetch. */
  onProfileSaved?: () => void
}

/**
 * Outer chrome: a top bar at every width, plus the tab bar on phones.
 */
export function AppShell({
  activeNav,
  onNavChange,
  userName,
  children,
  overlay,
  userId,
  onQuickLogged,
  onQuickLogSaved,
  onProfileSaved,
}: AppShellProps) {
  return (
    <QuickLogProvider userId={userId} onLogged={onQuickLogged} onSaved={onQuickLogSaved}>
      <CoachProvider>
        <MealPhotoProvider>
          <SettingsProvider onSaved={onProfileSaved}>
            <div className="flex min-h-dvh flex-col">
              <TopBar activeNav={activeNav} onNavChange={onNavChange} userName={userName} />

              {/* The phone's 1rem of vertical padding and the tab bar are what
                  `--page-h` in globals.css subtracts; keep the two in step. */}
              <main className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 pt-1 pb-[calc(var(--tabbar-h)+0.75rem+env(safe-area-inset-bottom))] md:px-8 md:py-7">
                {children}
              </main>

              <MobileTabBar activeNav={activeNav} onNavChange={onNavChange} />
              {overlay}
            </div>
          </SettingsProvider>
        </MealPhotoProvider>
      </CoachProvider>
    </QuickLogProvider>
  )
}
