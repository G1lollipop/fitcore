import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { AppShell } from '@/components/layout/app-shell'
import { en } from '@/lib/i18n/dictionaries/en'
import { TrainingMode } from '../training-mode'

const { Pass } = vi.hoisted(() => ({ Pass: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/app/actions/training', () => ({ finishTrainingSession: vi.fn() }))
vi.mock('@/lib/queries/training-history', () => ({
  useExerciseHistory: () => ({ data: [], isFetching: false, isUnread: false, refetch: vi.fn() }),
  useForgetWorkoutSets: () => vi.fn(),
}))
vi.mock('@/components/ai-chat/coach-context', () => ({
  CoachProvider: Pass,
  useCoach: () => ({ isOpen: false }),
}))
vi.mock('@/components/log-form/meal-photo-context', () => ({ MealPhotoProvider: Pass }))
vi.mock('@/components/log-form/quick-log-provider', () => ({ QuickLogProvider: Pass }))
vi.mock('@/components/settings/settings-context', () => ({ SettingsProvider: Pass }))
vi.mock('@/components/layout/account-menu', () => ({ AccountMenu: () => null }))

/** What `behind-workout:` in globals.css matches. */
const [, selector] = /@custom-variant behind-workout \{\s*&:where\((.*)\) \{/.exec(
  readFileSync(path.resolve(__dirname, '../../../app/globals.css'), 'utf8')
)!

const none = () => {}
const day = {
  day: 1,
  name: 'Push',
  exercises: [{ name: 'Dips', sets: 3, reps_min: 8, reps_max: 10 }],
}
const page = (training: boolean, otherTab = false) => (
  <AppShell activeNav="dashboard" onNavChange={none} userName="Sam">
    <button>Start</button>
    <div hidden={otherTab}>
      {training && (
        <TrainingMode planId="p" userId="u" day={day as never} onClose={none} onFinish={none} />
      )}
    </div>
  </AppShell>
)

// Covered, but still in the way of Tab and read by screen readers.
it('hides the page while a workout covers it, and gives the focus to the workout', () => {
  const { container, rerender } = render(page(false))
  const parts = [
    screen.getByRole('main'),
    screen.getByRole('banner'),
    // The tab bar of phones; the other one is in the header.
    screen.getAllByRole('navigation', { name: en.nav.main }).at(-1)!,
  ]
  screen.getByRole('button', { name: 'Start' }).focus()
  for (const part of parts) {
    expect(part).toHaveClass('behind-workout:covered')
    expect(part.matches(selector!)).toBe(false)
  }

  rerender(page(true))
  for (const part of parts) expect(part.matches(selector!)).toBe(true)
  const workout = container.querySelector('[data-workout]')!
  expect(workout).toHaveClass('visible')
  expect(workout).toHaveFocus()

  // Record was tapped just after Start: nothing would be left on the screen.
  rerender(page(true, true))
  for (const part of parts) expect(part.matches(selector!)).toBe(false)
  rerender(page(true))
  for (const part of parts) expect(part.matches(selector!)).toBe(true)

  rerender(page(false))
  for (const part of parts) expect(part.matches(selector!)).toBe(false)
})
