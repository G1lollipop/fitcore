import { act, render, screen, waitFor } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import OnboardingForm from '../onboarding-form'

const mocks = vi.hoisted(() => ({
  search: '',
  push: vi.fn(),
  load: vi.fn(),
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
  vi.stubGlobal('location', { ...window.location, replace: mocks.load })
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
async function answer(
  user: ReturnType<typeof open>,
  { goal = 'lose' as keyof typeof goals.options, age = '34', height = '165', weight = '78' } = {}
) {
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
    // Today and Settings must read the new row.
    expect(client.getQueryData(['user-settings'])).toBeUndefined()
  })

  it('ignores taps for a moment when Save takes the place of Next', async () => {
    const { classList } = document.documentElement
    classList.remove('pointer-events-none')
    await answer(open())
    expect(button(text.startJourney)).toBeInTheDocument()
    expect(classList).toContain('pointer-events-none')
    await waitFor(() => expect(classList).not.toContain('pointer-events-none'))
  })

  it('opens Today with a page load, because the router remembers that "/" led here', async () => {
    const user = open()
    await answer(user)
    mocks.save.mockResolvedValueOnce({ success: false, error: 'SAVE_FAILED' })
    await user.click(button(text.startJourney))
    expect(await screen.findByRole('alert')).toHaveTextContent(text.saveFailed)
    expect(mocks.load).not.toHaveBeenCalled()

    await user.click(button(text.startJourney))
    expect(mocks.load).toHaveBeenCalledWith('/')
    expect(mocks.push).not.toHaveBeenCalled()
    // No second save while the page loads.
    expect(button(text.saving)).toBeDisabled()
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

  it('goes back to Today without a page load after a save', async () => {
    const user = open('reassess=true')
    await screen.findByText(goals.ask)
    for (let i = 1; i < 4; i++) await user.click(button(text.next))
    await user.click(await screen.findByRole('button', { name: text.saveUpdate }))
    expect(mocks.push).toHaveBeenCalledWith('/')
    expect(mocks.load).not.toHaveBeenCalled()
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
      gender: 'female',
      age: 41,
      height: 168,
      weight: 72.5,
      activity_level: 'light',
      preferences: 'lose',
    })
    open('reassess=true')
    await screen.findByText(goals.ask)
    expect(option(en.goals.options.lose.label)).toHaveAttribute('aria-pressed', 'false')
    expect(button(text.next)).toBeDisabled()
  })

  it('leaves what was never saved empty instead of guessing it', async () => {
    mocks.getUserSettings.mockResolvedValue({
      gender: null,
      age: null,
      height: null,
      weight: null,
      activity_level: null,
    })
    const user = open('reassess=true')
    await screen.findByText(goals.ask)
    await user.click(option(goals.options.gain.label))
    await user.click(button(text.next))
    expect(screen.getByLabelText(text.ageLabel)).toHaveValue('')
    expect(button(text.next)).toBeDisabled()
  })
})

describe('units', () => {
  const { units } = en
  const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement
  const savedWith = () => mocks.save.mock.calls[0]![2]
  /** A new user up to the body step. */
  const toBody = async (user: ReturnType<typeof open>) => {
    await user.click(option(goals.options.maintain.label))
    await user.click(button(text.next))
    await user.click(button(text.genders.female))
    await user.type(field(text.ageLabel), '34')
    await user.click(button(text.next))
  }

  it('start in pounds and feet on a device in the US, and are stored with the metric values', async () => {
    deviceIn('America/Chicago')
    const user = open()
    await toBody(user)
    await user.type(field(units.feet), '5')
    await user.type(field(units.inches), '5')
    await user.type(field(units.weightLabel), '172')
    await user.click(option(text.activities.light.label))
    await user.click(button(text.next))
    await user.click(button(text.startJourney))
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({ height: 165, weight: 78.02 })
    expect(savedWith()).toEqual({ custom: false, bodyUnits: 'imperial' })
  })

  it.each([
    ['1.5', 156],
    ['2.5', 159],
    ['0.5', 154],
    ['1,5', 156],
  ])('store 5 ft %s in, typed key by key, as %i cm', async (inches, height) => {
    deviceIn('America/Chicago')
    const user = open()
    await toBody(user)
    await user.type(field(units.feet), '5')
    await user.type(field(units.inches), inches)
    await user.type(field(units.weightLabel), '172')
    await user.click(option(text.activities.light.label))
    await user.click(button(text.next))
    await user.click(button(text.startJourney))
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({ height })
  })

  it.each([
    ['5', '12', units.feetProblems.inches],
    ['5.11', '', units.feetProblems.feet],
  ])('refuse %s ft %s in and say why', async (feet, inches, message) => {
    deviceIn('America/Chicago')
    const user = open()
    await toBody(user)
    await user.type(field(units.feet), feet)
    if (inches) await user.type(field(units.inches), inches)
    await user.type(field(units.weightLabel), '172')
    await user.click(option(text.activities.light.label))
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(button(text.next)).toBeDisabled()
  })

  it('stay metric for US English outside the US', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const user = open()
    await toBody(user)
    expect(field(text.weightLabel)).toBeInTheDocument()
    expect(screen.queryByLabelText(units.feet)).not.toBeInTheDocument()
  })

  it('can be switched on the page without changing what was typed', async () => {
    const user = open()
    await toBody(user)
    await user.type(field(text.weightLabel), '78.3')
    await user.click(button(units.bodyOptions.imperial))
    expect(field(units.weightLabel)).toHaveValue('172.6')
    await user.click(button(units.bodyOptions.metric))
    expect(field(text.weightLabel)).toHaveValue('78.3')
  })

  it('name a limit in pounds', async () => {
    deviceIn('America/Chicago')
    const user = open()
    await toBody(user)
    await user.type(field(units.feet), '5')
    await user.type(field(units.weightLabel), '30')
    await user.click(option(text.activities.light.label))
    await user.click(button(text.next))
    expect(screen.getByRole('alert')).toHaveTextContent(units.imperialErrors.WEIGHT_INVALID)
  })

  it('stay metric for an existing user reassessing on a US device, and are not written', async () => {
    deviceIn('America/Chicago')
    const user = open('reassess=true')
    await waitFor(() => expect(option(goals.options.maintain.label)).toHaveAttribute('aria-pressed', 'true'))
    await user.click(button(text.next))
    await user.click(button(text.next))
    expect(field(text.weightLabel)).toHaveValue('72.5')
    await user.click(button(text.next))
    await user.click(button(text.saveUpdate))
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({ height: 168, weight: 72.5 })
    expect(savedWith()).toEqual({ custom: false })
  })

  it('render the same on the server and in a US browser', async () => {
    mocks.search = ''
    const page = (
      <QueryClientProvider client={new QueryClient()}>
        <OnboardingForm userName="Sam" />
      </QueryClientProvider>
    )
    const container = document.body.appendChild(document.createElement('div'))
    deviceIn('UTC')
    container.innerHTML = renderToString(page)
    deviceIn('America/Chicago')
    const onRecoverableError = vi.fn()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const root = await act(async () => hydrateRoot(container, page, { onRecoverableError }))
    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    act(() => root.unmount())
    container.remove()
    errorSpy.mockRestore()
  })
})
