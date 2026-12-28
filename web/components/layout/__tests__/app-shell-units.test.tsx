import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { useGymUnit } from '@/components/units/units-context'
import { AppShell } from '../app-shell'

const { Pass } = vi.hoisted(() => ({ Pass: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/components/ai-chat/coach-context', () => ({ CoachProvider: Pass, useCoach: () => ({ isOpen: false }) }))
vi.mock('@/components/meal/meal-photo-context', () => ({ MealPhotoProvider: Pass }))
vi.mock('@/components/log-form/quick-log-provider', () => ({ QuickLogProvider: Pass }))
vi.mock('@/components/settings/settings-context', () => ({ SettingsProvider: Pass }))
vi.mock('../top-bar', () => ({ TopBar: () => null }))
vi.mock('../mobile-tab-bar', () => ({ MobileTabBar: () => null }))

const Unit = () => <p>{useGymUnit()}</p>

it('gives the units to the page and to what lies over it', () => {
  render(
    <AppShell
      activeNav="dashboard"
      onNavChange={() => {}}
      userName="Sam"
      units={{ body: 'imperial', gym: null }}
      overlay={<Unit />}
    >
      <Unit />
    </AppShell>
  )
  expect(screen.getAllByText('lb')).toHaveLength(2)
})
