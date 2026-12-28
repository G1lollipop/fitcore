import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { read, save, toast } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: read }))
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
    gender: 'female',
    age: 41,
    height: 168,
    weight: 72,
    activity_level: 'light',
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  })
})

function open() {
  const onOpenChange = vi.fn()
  const onSaved = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NutritionTargetsDialog open onOpenChange={onOpenChange} onSaved={onSaved} />
    </QueryClientProvider>
  )
  return { user: userEvent.setup({ delay: null }), onOpenChange, onSaved }
}

it('says what the macros add up to only when the typed calories clearly do not fit', async () => {
  const { user } = open()
  const type = async (label: string, value: string) => {
    await user.clear(await screen.findByLabelText(label))
    if (value) await user.type(screen.getByLabelText(label), value)
  }
  const line = () => screen.queryByText(/These macros add up/)
  await calories()
  expect(line()).not.toBeInTheDocument()
  await type(text.calories, '1900')
  expect(line()).not.toBeInTheDocument()
  await type(text.calories, '900')
  expect(line()).toHaveTextContent(en.goals.macrosAddUp(2030))
  // It changes no number, and an empty field is not compared.
  expect(screen.getByLabelText(text.protein)).toHaveValue(150)
  await type(text.protein, '')
  expect(line()).not.toBeInTheDocument()
})

describe('NutritionTargetsDialog without an answer from the server', () => {
  it('unlocks after saving, keeps the numbers and says so', async () => {
    const label = text.save
    const title = text.saveFailed
    save.mockImplementation(lost)
    const { user, onOpenChange, onSaved } = open()
    await user.clear(await calories())
    await user.type(await calories(), '2400')
    await user.click(screen.getByRole('button', { name: label }))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ variant: 'destructive', title, description: en.errors.NO_ANSWER })
    )
    expect(screen.getByRole('button', { name: label })).toBeEnabled()
    expect(await calories()).toHaveValue(2400)
    expect(onOpenChange).not.toHaveBeenCalled()
    // They may have been stored all the same, so everything showing them is read again.
    expect(onSaved).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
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

describe('suggested and typed targets', () => {
  const stored = {
    gender: 'male',
    age: 30,
    height: 180,
    weight: 80,
    activity_level: 'moderate',
    preferences: { goal: 'lose' },
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  }
  const how = 'About 15% below your estimated maintenance of 2,759.'
  const useSuggested = `${en.goals.useSuggested} (2,350 kcal)`

  it('fills in the suggestion for the stored goal only when asked to, and explains it', async () => {
    read.mockResolvedValue(stored)
    save.mockResolvedValue({ success: true })
    const { user } = open()
    expect(await calories()).toHaveValue(2000)
    expect(screen.queryByText(how)).not.toBeInTheDocument()
    expect(screen.queryByText(en.goals.customHint)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: useSuggested }))
    expect(await calories()).toHaveValue(2350)
    expect(screen.getByText(how)).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()

    await user.type(await calories(), '1')
    expect(screen.queryByText(how)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: useSuggested }))
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(save).toHaveBeenCalledWith({ calories: 2350, protein: 130, carbs: 311, fat: 65 })
  })

  it('says which stored targets were typed by hand', async () => {
    read.mockResolvedValue({ ...stored, preferences: { customTargets: true } })
    open()
    expect(await screen.findByText(en.goals.customHint)).toBeInTheDocument()
  })

  it('confirms calories below the floor with a second tap', async () => {
    read.mockResolvedValue(stored)
    save.mockResolvedValue({ success: true })
    const { user } = open()
    await user.clear(await calories())
    await user.type(await calories(), '1400')
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(screen.getByRole('alert')).toHaveTextContent(en.goals.belowFloor(1500))
    expect(save).not.toHaveBeenCalled()

    // Another number has not been confirmed yet.
    await user.clear(await calories())
    await user.type(await calories(), '1300')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(save).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: en.goals.saveAnyway }))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ calories: 1300 }))
  })

  it('does not ask to confirm its own suggestion below the floor', async () => {
    read.mockResolvedValue({
      ...stored,
      gender: 'female',
      age: 70,
      height: 150,
      weight: 45,
      activity_level: 'sedentary',
    })
    save.mockResolvedValue({ success: true })
    const { user } = open()
    await user.click(await screen.findByRole('button', { name: `${en.goals.useSuggested} (1,050 kcal)` }))
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ calories: 1050 }))
  })

  it('suggests nothing for extreme details, and still saves typed numbers', async () => {
    read.mockResolvedValue({
      ...stored,
      gender: 'female',
      age: 95,
      height: 140,
      weight: 30,
      activity_level: 'sedentary',
    })
    save.mockResolvedValue({ success: true })
    const { user } = open()
    expect(await screen.findByText(en.goals.noSuggestion)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: new RegExp(en.goals.useSuggested) })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(save).toHaveBeenCalledWith({ calories: 2000, protein: 150, carbs: 200, fat: 70 })
  })
})
