import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import OnboardingForm from '../onboarding-form'

const mocks = vi.hoisted(() => ({
  search: '',
  push: vi.fn(),
  getUserSettings: vi.fn(),
  calculate: vi.fn(),
  save: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}))
vi.mock('@/app/actions/onboarding', () => ({
  getUserSettings: mocks.getUserSettings,
  calculateNutritionRecommendation: mocks.calculate,
  saveOnboardingData: mocks.save,
}))

const text = en.onboarding
const button = (name: string) => screen.getByRole('button', { name })

function open(search = '') {
  mocks.search = search
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OnboardingForm userName="Sam" />
    </QueryClientProvider>
  )
  return userEvent.setup({ delay: null })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUserSettings.mockResolvedValue({
    gender: 'female',
    age: 41,
    height: 168,
    weight: 72.5,
    activity_level: 'light',
  })
  mocks.calculate.mockResolvedValue({ success: false })
})

describe('a new user', () => {
  it('starts with nothing filled in, and cannot go on until it is', async () => {
    const user = open()
    expect(screen.getByLabelText(text.ageLabel)).toHaveValue('')
    expect(button(text.genders.male)).toHaveAttribute('aria-pressed', 'false')
    expect(button(text.genders.female)).toHaveAttribute('aria-pressed', 'false')
    expect(button(text.next)).toBeDisabled()
    // There is no app to go back to yet.
    expect(screen.queryByRole('button', { name: en.common.cancel })).not.toBeInTheDocument()

    await user.type(screen.getByLabelText(text.ageLabel), '30')
    expect(button(text.next)).toBeDisabled()
    await user.click(button(text.genders.female))
    await user.click(button(text.next))

    expect(screen.getByLabelText(text.heightLabel)).toHaveValue('')
    expect(screen.getByLabelText(text.weightLabel)).toHaveValue('')
    await user.type(screen.getByLabelText(text.heightLabel), '168.5')
    await user.type(screen.getByLabelText(text.weightLabel), '61,5')
    expect(button(text.next)).toBeDisabled()
    await user.click(screen.getByRole('button', { name: new RegExp(text.activities.light!.label) }))
    await user.click(button(text.next))

    expect(mocks.calculate).toHaveBeenCalledWith({
      gender: 'female',
      age: 30,
      height: 168.5,
      weight: 61.5,
      activityLevel: 'light',
    })
  })
})

describe('a returning user', () => {
  it('starts from the saved details and can edit a decimal weight', async () => {
    const user = open('reassess=true')
    expect(await screen.findByLabelText(text.ageLabel)).toHaveValue('41')
    await user.click(button(text.next))
    const weight = screen.getByLabelText(text.weightLabel)
    expect(weight).toHaveValue('72.5')
    await user.type(weight, '5')
    expect(weight).toHaveValue('72.55')
    await user.clear(weight)
    await user.type(weight, '7.1.5kg')
    expect(weight).toHaveValue('7.15')
  })

  it.each([1, 2, 3])('can cancel on step %i without saving anything', async (step) => {
    const user = open('reassess=true')
    await screen.findByLabelText(text.ageLabel)
    for (let i = 1; i < step; i++) await user.click(button(text.next))
    await waitFor(() => expect(screen.getByText(text.progress(step, 3))).toBeInTheDocument())

    await user.click(button(en.common.cancel))
    expect(mocks.push).toHaveBeenCalledWith('/')
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('leaves what was never saved empty instead of guessing it', async () => {
    mocks.getUserSettings.mockResolvedValue({ gender: null, age: null, height: null, weight: null, activity_level: null })
    open('reassess=true')
    expect(await screen.findByLabelText(text.ageLabel)).toHaveValue('')
    expect(button(text.next)).toBeDisabled()
  })
})
