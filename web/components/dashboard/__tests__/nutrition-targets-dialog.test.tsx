import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { read, recalc, save, toast } = vi.hoisted(() => ({ read: vi.fn(), recalc: vi.fn(), save: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: read, calculateNutritionRecommendation: recalc }))
vi.mock('@/app/actions/settings', () => ({ updateDietPlan: save }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

import { NutritionTargetsDialog } from '../nutrition-targets-dialog'

const text = en.plans.dietPlan
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const calories = () => screen.findByLabelText(text.calories)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  read.mockResolvedValue({
    gender: 'female', age: 41, height: 168, weight: 72, activity_level: 'light',
    target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70,
  })
})

function open() {
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NutritionTargetsDialog open onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  return { user: userEvent.setup({ delay: null }), onOpenChange }
}

describe('NutritionTargetsDialog without an answer from the server', () => {
  it.each([
    ['saving', save, text.save, text.saveFailed],
    ['recalculating', recalc, text.recalc, text.recalcFailed],
  ])('unlocks after %s, keeps the numbers and says so', async (_what, action, label, title) => {
    action.mockImplementation(lost)
    const { user, onOpenChange } = open()
    await user.clear(await calories())
    await user.type(await calories(), '2400')
    await user.click(screen.getByRole('button', { name: label }))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ variant: 'destructive', title, description: en.errors.NO_ANSWER })
    )
    expect(screen.getByRole('button', { name: label })).toBeEnabled()
    expect(await calories()).toHaveValue(2400)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('says so while offline, then fills in once the connection is back', async () => {
    onlineManager.setOnline(false)
    try {
      open()
      expect(await screen.findByRole('alert')).toHaveTextContent(en.common.loadFailed.targets)
      expect(read).not.toHaveBeenCalled()
      act(() => onlineManager.setOnline(true))
      expect(await calories()).toHaveValue(2000)
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it('offers to read the targets again instead of an empty form', async () => {
    read.mockImplementationOnce(lost)
    const { user } = open()
    expect(await screen.findByRole('alert')).toHaveTextContent(en.common.loadFailed.targets)
    expect(screen.queryByLabelText(text.calories)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
    expect(await calories()).toHaveValue(2000)
  })
})
