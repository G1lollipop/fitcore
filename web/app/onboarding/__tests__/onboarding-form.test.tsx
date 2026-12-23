import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import OnboardingForm from '../onboarding-form'

const mocks = vi.hoisted(() => ({
  search: '',
  push: vi.fn(),
  getUserSettings: vi.fn(),
  tip: vi.fn(),
  save: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}))
vi.mock('@/app/actions/onboarding', () => ({
  getUserSettings: mocks.getUserSettings,
  getNutritionTip: mocks.tip,
  saveOnboardingData: mocks.save,
}))

const text = en.onboarding
const button = (name: string) => screen.getByRole('button', { name })
const option = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) })

let client: QueryClient

function open(search = '') {
  mocks.search = search
  client = new QueryClient()
  client.setQueryData(['user-settings'], 'as it was')
  render(
    <QueryClientProvider client={client}>
      <OnboardingForm userName="Sam" />
    </QueryClientProvider>
  )
  return userEvent.setup({ delay: null })
}

/** Where the device is, by its clock. */
const deviceIn = (timeZone: string) =>
  vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions)

beforeEach(() => {
  vi.clearAllMocks()
  deviceIn('Europe/Berlin')
  mocks.getUserSettings.mockResolvedValue({
    gender: 'female',
    age: 41,
    height: 168,
    weight: 72.5,
    activity_level: 'light',
    preferences: { goal: 'maintain' },
    target_calories: 1900,
    target_protein: 111,
    target_carbs: 222,
    target_fat: 55,
  })
  mocks.tip.mockResolvedValue({ success: true, tip: 'Eat well.' })
  mocks.save.mockResolvedValue({ success: true })
})

const { goals } = en

/** Fill in the four steps up to the result. */
async function answer(user: ReturnType<typeof open>, { goal = 'lose' as keyof typeof goals.options, age = '34', height = '165', weight = '78' } = {}) {
  await user.click(option(goals.options[goal].label))
  await user.click(button(text.next))
  await user.click(button(text.genders.female))
  await user.type(screen.getByLabelText(text.ageLabel), age)
  await user.click(button(text.next))
  await user.type(screen.getByLabelText(text.heightLabel), height)
  await user.type(screen.getByLabelText(text.weightLabel), weight)
  await user.click(option(text.activities.light!.label))
  await user.click(button(text.next))
}

describe('a new user', () => {
  it('starts with nothing filled in, and cannot go on until it is', async () => {
    const user = open()
    for (const { label } of Object.values(goals.options)) {
      expect(option(label)).toHaveAttribute('aria-pressed', 'false')
    }
    expect(screen.getByText(goals.health)).toBeInTheDocument()
    expect(button(text.next)).toBeDisabled()
    // There is no app to go back to yet.
    expect(screen.queryByRole('button', { name: en.common.cancel })).not.toBeInTheDocument()
    await user.click(option(goals.options.lose.label))
    await user.click(button(text.next))

    expect(screen.getByLabelText(text.ageLabel)).toHaveValue('')
    expect(button(text.genders.male)).toHaveAttribute('aria-pressed', 'false')
    expect(button(text.genders.female)).toHaveAttribute('aria-pressed', 'false')
    await user.type(screen.getByLabelText(text.ageLabel), '34')
    expect(button(text.next)).toBeDisabled()
    await user.click(button(text.genders.female))
    await user.click(button(text.next))

    expect(screen.getByLabelText(text.heightLabel)).toHaveValue('')
    await user.type(screen.getByLabelText(text.heightLabel), '165')
    await user.type(screen.getByLabelText(text.weightLabel), '78,0')
    expect(button(text.next)).toBeDisabled()
    await user.click(option(text.activities.light!.label))
    await user.click(button(text.next))

    // The numbers do not wait for the AI, which is not even asked.
    expect(screen.getByText('1,730')).toBeInTheDocument()
    expect(screen.getByText('About 15% below your estimated maintenance of 2,035.')).toBeInTheDocument()
    expect(screen.getByText(goals.exercise)).toBeInTheDocument()
    expect(screen.getByText(goals.estimate)).toBeInTheDocument()
    expect(mocks.tip).not.toHaveBeenCalled()

    await user.click(button(text.startJourney))
    expect(mocks.save).toHaveBeenCalledWith(
      { gender: 'female', age: 34, height: 165, weight: 78, activityLevel: 'light', goal: 'lose' },
      { calories: 1730, protein: 110, carbs: 215, fat: 48 },
      { custom: false, bodyUnits: 'metric' }
    )
    expect(mocks.push).toHaveBeenCalledWith('/')
    // Today and Settings must read the new row.
    expect(client.getQueryData(['user-settings'])).toBeUndefined()
  })

  it.each([
    ['under 18', { age: '17' }, goals.noDeficit.under18],
    ['at a BMI below 18.5', { height: '170', weight: '52' }, goals.noDeficit.lowWeight],
  ])('gets maintenance and the reason %s, and keeps that as the goal', async (_who, details, why) => {
    const user = open()
    await answer(user, details)
    expect(screen.getByText(why)).toBeInTheDocument()
    expect(screen.getByText(/This target keeps your weight steady/)).toBeInTheDocument()
    await user.click(button(text.startJourney))
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({ goal: 'maintain' })
  })

  it('is told about impossible details on the step that asks for them', async () => {
    const user = open()
    await user.click(option(goals.options.gain.label))
    await user.click(button(text.next))
    await user.click(button(text.genders.male))
    await user.type(screen.getByLabelText(text.ageLabel), '12')
    await user.click(button(text.next))
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.AGE_INVALID!)
    expect(screen.getByLabelText(text.ageLabel)).toBeInTheDocument()
  })

  it('can adjust the target, and confirms one below the floor with a second tap', async () => {
    const user = open()
    await answer(user)
    await user.click(button(goals.adjust))
    const calories = screen.getByLabelText(en.plans.dietPlan.calories)
    expect(calories).toHaveValue(1730)
    await user.clear(calories)
    await user.type(calories, '1100')
    await user.click(button(text.startJourney))
    expect(screen.getByRole('alert')).toHaveTextContent(goals.belowFloor(1200))
    expect(mocks.save).not.toHaveBeenCalled()

    await user.click(button(goals.saveAnyway))
    expect(mocks.save.mock.calls[0]!.slice(1)).toEqual([
      { calories: 1100, protein: 110, carbs: 215, fat: 48 },
      { custom: true, bodyUnits: 'metric' },
    ])
  })

  it('gets an AI tip only when asking for it, and can start without one', async () => {
    const user = open()
    await answer(user)
    mocks.tip.mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' })
    await user.click(button(goals.tip.get))
    expect(await screen.findByRole('alert')).toHaveTextContent(goals.tip.failed)
    expect(button(text.startJourney)).toBeEnabled()
    await user.click(button(goals.tip.get))
    expect(await screen.findByText('Eat well.')).toBeInTheDocument()
  })

  it('never shows a tip that was written for other details', async () => {
    const user = open()
    await answer(user)
    let arrive!: (result: unknown) => void
    mocks.tip.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
    await user.click(button(goals.tip.get))
    await user.click(button(text.back))
    await user.click(button(text.back))
    await user.clear(screen.getByLabelText(text.ageLabel))
    await user.type(screen.getByLabelText(text.ageLabel), '15')
    await user.click(button(text.next))
    await user.click(button(text.next))
    await act(async () => arrive({ success: true, tip: 'A tip for an adult.' }))
    expect(screen.queryByText('A tip for an adult.')).not.toBeInTheDocument()

    // One for the new details can be asked for.
    await user.click(button(goals.tip.get))
    expect(await screen.findByText('Eat well.')).toBeInTheDocument()
    expect(mocks.tip.mock.lastCall![0]).toMatchObject({ age: 15 })
  })

  it('drops typed targets when an answer changes', async () => {
    const user = open()
    await answer(user)
    await user.click(button(goals.adjust))
    await user.clear(screen.getByLabelText(en.plans.dietPlan.calories))
    await user.type(screen.getByLabelText(en.plans.dietPlan.calories), '1900')
    await user.click(button(text.back))
    await user.type(screen.getByLabelText(text.weightLabel), '.5')
    await user.click(button(text.next))
    expect(screen.queryByLabelText(en.plans.dietPlan.calories)).not.toBeInTheDocument()
    await user.click(button(text.startJourney))
    expect(mocks.save.mock.calls[0]![1].calories).not.toBe(1900)
    expect(mocks.save.mock.calls[0]![2]).toEqual({ custom: false, bodyUnits: 'metric' })
  })

  it('gets no suggestion for extreme details, and finishes with typed targets', async () => {
    const user = open()
    await answer(user, { goal: 'maintain', age: '95', height: '140', weight: '30' })
    expect(screen.getByText(goals.noSuggestion)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: goals.tip.get })).not.toBeInTheDocument()
    expect(button(text.startJourney)).toBeDisabled()

    const plan = en.plans.dietPlan
    await user.type(screen.getByLabelText(plan.calories), '1100')
    await user.type(screen.getByLabelText(plan.protein), '60')
    await user.type(screen.getByLabelText(plan.carbs), '130')
    expect(button(text.startJourney)).toBeDisabled()
    await user.type(screen.getByLabelText(plan.fat), '35')
    await user.click(button(text.startJourney))
    expect(screen.getByRole('alert')).toHaveTextContent(goals.belowFloor(1200))
    await user.click(button(goals.saveAnyway))
    expect(mocks.save.mock.calls[0]!.slice(1)).toEqual([
      { calories: 1100, protein: 60, carbs: 130, fat: 35 },
      { custom: true, bodyUnits: 'metric' },
    ])
  })
})

describe('a returning user', () => {
  it('starts from the saved details and can edit a decimal weight', async () => {
    const user = open('reassess=true')
    await waitFor(() => expect(option(goals.options.maintain.label)).toHaveAttribute('aria-pressed', 'true'))
    await user.click(button(text.next))
    expect(screen.getByLabelText(text.ageLabel)).toHaveValue('41')
    await user.click(button(text.next))
    const weight = screen.getByLabelText(text.weightLabel)
    expect(weight).toHaveValue('72.5')
    await user.type(weight, '5')
    expect(weight).toHaveValue('72.55')
    await user.clear(weight)
    await user.type(weight, '7.1.5kg')
    expect(weight).toHaveValue('7.15')
  })

  it.each([1, 2, 3, 4])('can cancel on step %i without saving anything', async (step) => {
    const user = open('reassess=true')
    await screen.findByText(goals.ask)
    for (let i = 1; i < step; i++) await user.click(button(text.next))
    await waitFor(() => expect(screen.getByText(text.progress(step, 4))).toBeInTheDocument())

    await user.click(button(en.common.cancel))
    expect(mocks.push).toHaveBeenCalledWith('/')
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('says so when the saved details cannot be read, and tries again', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.getUserSettings.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
    const user = open('reassess=true')
    expect(await screen.findByRole('alert')).toHaveTextContent(en.resilience.profileFailed)
    await user.click(button(en.resilience.backToToday))
    expect(mocks.push).toHaveBeenCalledWith('/')

    await user.click(button(en.common.tryAgain))
    await screen.findByText(goals.ask)
    expect(option(goals.options.maintain.label)).toHaveAttribute('aria-pressed', 'true')
    errorSpy.mockRestore()
  })

  it('keeps the targets on screen when saving them gets an answer that is not one', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.save.mockRejectedValue(new Error('An unexpected response was received from the server.'))
    const user = open('reassess=true')
    await screen.findByText(goals.ask)
    for (let i = 1; i < 4; i++) await user.click(button(text.next))
    // The current targets stand next to the new ones, with where these come from.
    expect(await screen.findByText('now 1,900')).toBeInTheDocument()
    expect(screen.getByText('now 111 g')).toBeInTheDocument()
    expect(screen.getByText('About your estimated maintenance of 1,937.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: text.saveUpdate }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/sign in again/)
    expect(button(text.saveUpdate)).toBeEnabled()
    // It may have been stored all the same.
    expect(client.getQueryData(['user-settings'])).toBeUndefined()
    expect(screen.getByText('1,940')).toBeInTheDocument()
    errorSpy.mockRestore()
  })

  it('has to choose a goal when none was stored, or nothing usable', async () => {
    mocks.getUserSettings.mockResolvedValue({
      gender: 'female', age: 41, height: 168, weight: 72.5, activity_level: 'light', preferences: 'lose',
    })
    open('reassess=true')
    await screen.findByText(goals.ask)
    expect(option(en.goals.options.lose.label)).toHaveAttribute('aria-pressed', 'false')
    expect(button(text.next)).toBeDisabled()
  })

  it('leaves what was never saved empty instead of guessing it', async () => {
    mocks.getUserSettings.mockResolvedValue({ gender: null, age: null, height: null, weight: null, activity_level: null })
    const user = open('reassess=true')
    await screen.findByText(goals.ask)
    await user.click(option(goals.options.gain.label))
    await user.click(button(text.next))
    expect(screen.getByLabelText(text.ageLabel)).toHaveValue('')
    expect(button(text.next)).toBeDisabled()
  })
})
