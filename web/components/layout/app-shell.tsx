'use client'

import type { ReactNode } from 'react'
import type { QuickLogResult } from '@/app/actions/quickLog'
import { CoachProvider, useCoach } from '@/components/ai-chat/coach-context'
import { MealPhotoProvider } from '@/components/log-form/meal-photo-context'
import { QuickLogProvider } from '@/components/log-form/quick-log-provider'
import { SettingsProvider } from '@/components/settings/settings-context'
import type { QuickLogContextValue } from '@/hooks/use-quick-log'
import { UnitsProvider } from '@/components/units/units-context'
import type { UnitChoice } from '@/lib/units'
import { MobileTabBar } from './mobile-tab-bar'
import { TopBar } from './top-bar'

interface AppShellProps {
  activeNav: string
  onNavChange: (id: string) => void
  userName: string
  children: ReactNode
  /** On phones the page's title, in place of the wordmark. */
  phoneTitle?: ReactNode
  /** Optional overlay slot (the coach panel and the meal-photo dialog). */
  overlay?: ReactNode
  /** The user's units, for every weight below. */
  units?: UnitChoice
  /** Auth'd user id, passed down to the ⌘K command bar. */
  userId?: string
  /** See `onLogged` in `QuickLogContextValue`. */
  onQuickLogged?: QuickLogContextValue['onLogged']
  /** Receives what the ⌘K bar saved, so Today can show it for checking. */
  onQuickLogSaved?: (text: string, items: QuickLogResult[]) => void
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
  phoneTitle,
  units,
  userId,
  onQuickLogged,
  onQuickLogSaved,
}: AppShellProps) {
  return (
    <UnitsProvider choice={units}>
      <QuickLogProvider userId={userId} onLogged={onQuickLogged} onSaved={onQuickLogSaved}>
        <CoachProvider>
          <MealPhotoProvider>
            <SettingsProvider>
              <Frame>
                <TopBar
                  activeNav={activeNav}
                  onNavChange={onNavChange}
                  userName={userName}
                  phoneTitle={phoneTitle}
                />

                {/* The phone's 1rem of vertical padding and the tab bar are what
                    `--page-h` in globals.css subtracts; keep the two in step. */}
                <main className="mx-auto w-full under-coach:invisible behind-workout:covered max-w-6xl min-w-0 flex-1 px-4 pt-1 pb-[calc(var(--tabbar-h)+0.75rem+env(safe-area-inset-bottom))] md:px-8 md:py-7">
                  {children}
                </main>

                <MobileTabBar activeNav={activeNav} onNavChange={onNavChange} />
                {overlay}
              </Frame>
            </SettingsProvider>
          </MealPhotoProvider>
        </CoachProvider>
      </QuickLogProvider>
    </UnitsProvider>
  )
}

/** Leaves the room for the coach that is beside the page (see `beside-coach` in globals.css). */
function Frame({ children }: { children: ReactNode }) {
  const { isOpen } = useCoach()
  return (
    <div
      data-coach-open={isOpen || undefined}
      className="flex min-h-dvh flex-col beside-coach:pr-(--coach-w)"
    >
      {children}
    </div>
  )
}
