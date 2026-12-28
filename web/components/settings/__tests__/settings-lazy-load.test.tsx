import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NutritionTargetsDialog } from '@/components/dashboard/nutrition-targets-dialog'
import { en } from '@/lib/i18n/dictionaries/en'
import { SettingsSheet } from '../settings-sheet'

// The settings row on the server.
const { row, getUserSettings } = vi.hoisted(() => ({
  row: {
    age: 30,
    height: 180,
    weight: 80,
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  },
  getUserSettings: vi.fn(),
}))

vi.mock('@/app/actions/onboarding', () => ({
  getUserSettings,
}))
vi.mock('@/app/actions/settings', () => ({
  updateDietPlan: async (next: { calories: number }) => {
    row.target_calories = next.calories
    return { success: true }
  },
  updateUserSettings: vi.fn(),
}))
vi.mock('@/lib/queries/log-changes', () => ({ useLogChanges: () => ({ handleTargetsSaved: vi.fn() }) }))
vi.mock('@/app/actions/demo', () => ({ getDemoStatus: async () => ({ isGuest: false }) }))
vi.mock('@/app/actions/auth', () => ({ signOut: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))

function Page() {
  const [open, setOpen] = useState<'targets' | 'settings' | null>(null)
  return (
    <>
      <button onClick={() => setOpen('targets')}>targets</button>
      <button onClick={() => setOpen('settings')}>settings</button>
      <NutritionTargetsDialog open={open === 'targets'} onOpenChange={() => setOpen(null)} />
      <SettingsSheet open={open === 'settings'} onOpenChange={() => setOpen(null)} />
    </>
  )
}

const calories = () => screen.findByLabelText(en.plans.dietPlan.calories)

beforeEach(() => {
  row.target_calories = 2000
  getUserSettings.mockReset().mockImplementation(async () => ({ ...row }))
})

describe('Settings and Targets', () => {
  it('read the settings on the first open only, and share them', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>
    )
    expect(getUserSettings).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'targets' }))
    expect(await calories()).toHaveValue(2000)
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'settings' }))
    expect(await screen.findByLabelText(en.settings.age)).toHaveValue(30)
    expect(getUserSettings).toHaveBeenCalledTimes(1)
  })

  it('never fill the form from the row as it was before a save', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('button', { name: 'targets' }))
    const input = await calories()
    await user.clear(input)
    await user.type(input, '2400')

    // Reopen while the read that follows the save is still on its way.
    let release!: () => void
    getUserSettings.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ ...row }))))
    await user.click(screen.getByRole('button', { name: en.plans.dietPlan.save }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'targets' }))
    expect(screen.queryByLabelText(en.plans.dietPlan.calories)).not.toBeInTheDocument()

    await act(async () => release())
    expect(await calories()).toHaveValue(2400)
  })
})
