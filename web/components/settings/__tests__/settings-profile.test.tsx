import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { UnitChange } from '@/lib/metrics/daily-targets'
import { meanToSave } from '@/lib/utils/unsaved-meals'
import { signOut } from '@/app/actions/auth'
import { SettingsSheet } from '../settings-sheet'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  update: vi.fn(),
  toast: vi.fn(),
  read: vi.fn(),
  refresh: vi.fn(),
  units: vi.fn(),
  demo: vi.fn(),
}))
vi.mock('@/lib/queries/log-changes', () => ({ useLogChanges: () => ({ handleTargetsSaved: mocks.refresh }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('@/app/actions/onboarding', () => ({
  getUserSettings: mocks.read,
}))
vi.mock('@/app/actions/settings', () => ({ updateUserSettings: mocks.update, updateUnits: mocks.units }))
vi.mock('@/app/actions/demo', () => ({ getDemoStatus: mocks.demo }))
vi.mock('@/app/actions/auth', () => ({ signOut: vi.fn() }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))

const text = en.settings
const REASSESS = '/onboarding?reassess=true'

async function open() {
  const user = userEvent.setup({ delay: null })
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsSheet open onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  const weight = await screen.findByLabelText(text.weight)
  const setWeight = async (value: string) => {
    await user.clear(weight)
    await user.type(weight, value)
  }
  const tap = (name: string) => user.click(screen.getByRole('button', { name }))
  return { setWeight, tap, onOpenChange }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.demo.mockReset().mockResolvedValue({ isGuest: false })
  mocks.update.mockReset().mockResolvedValue({ success: true })
  mocks.units.mockReset().mockResolvedValue({ success: true })
  mocks.read.mockReset().mockResolvedValue({
    gender: 'male',
    age: 30,
    height: 180,
    weight: 80,
    activity_level: 'moderate',
    preferences: null,
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  })
})

it('offers to read a profile that failed to load again, and keeps the rest of Settings', async () => {
  mocks.read.mockRejectedValueOnce(new Error('no database'))
  const user = userEvent.setup({ delay: null })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SettingsSheet open onOpenChange={vi.fn()} />
    </QueryClientProvider>
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(en.resilience.profileFailed)
  expect(screen.queryByLabelText(text.weight)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: text.save })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: text.signOut })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
  expect(await screen.findByLabelText(text.weight)).toHaveValue(80)
})

describe('while a meal on Today is not saved', () => {
  it.each([
    ['opening the goals', text.reassessGoals, () => mocks.push],
    ['signing out', text.signOut, () => vi.mocked(signOut)],
  ])('asks before %s', async (_, button, leaves) => {
    const saved = meanToSave()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { tap } = await open()
    await tap(button)
    expect(confirm).toHaveBeenCalledWith(en.logForm.photo.leave)
    expect(leaves()).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await tap(button)
    await waitFor(() => expect(leaves()).toHaveBeenCalledTimes(1))
    // Saved by now: nothing to ask.
    saved()
    confirm.mockClear()
    await tap(button)
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })
})

describe('Reassess nutrition goals', () => {
  it('saves unsaved changes first', async () => {
    const { setWeight, tap } = await open()
    await setWeight('72.5')
    await tap(text.reassessGoals)

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(REASSESS))
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ weight: 72.5, age: 30 }))
    expect(mocks.update.mock.invocationCallOrder[0]!).toBeLessThan(mocks.push.mock.invocationCallOrder[0]!)
  })

  it('opens directly when nothing was changed', async () => {
    const { tap } = await open()
    await tap(text.reassessGoals)
    expect(mocks.push).toHaveBeenCalledWith(REASSESS)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it.each([
    ['is refused', () => mocks.update.mockResolvedValue({ success: false, error: 'WEIGHT_INVALID' })],
    ['never gets through', () => mocks.update.mockRejectedValue(new Error('offline'))],
  ])('stays on the unsaved change when saving it %s', async (_how, fail) => {
    fail()
    const { setWeight, tap } = await open()
    await setWeight('5')
    await tap(text.reassessGoals)

    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.saveFailed })))
    expect(mocks.push).not.toHaveBeenCalled()
    expect(screen.getByLabelText(text.weight)).toHaveValue(5)
  })
})

describe('Save changes', () => {
  it('says the targets are unchanged after a new weight, and offers to update them', async () => {
    const { setWeight, tap, onOpenChange } = await open()
    await setWeight('76')
    await tap(text.save)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    const { title, description, action } = mocks.toast.mock.calls[0]![0] as {
      title: string
      description: string
      action: ReactElement<{ onClick: () => void }>
    }
    expect(title).toBe(text.saved)
    expect(description).toBe(text.targetsUnchanged)
    action.props.onClick()
    expect(mocks.push).toHaveBeenCalledWith(REASSESS)
  })

  it('does not mention targets when the weight is the same', async () => {
    const { tap } = await open()
    await tap(text.save)
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ title: text.saved }))
  })
})

describe('The goal', () => {
  const { goals } = en
  const pressed = (name: string | RegExp) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true'
  const useNew = new RegExp(`^${goals.offer.update}`)

  it('is shown as not chosen, and opening Settings offers nothing', async () => {
    await open()
    expect(screen.getByRole('group', { name: goals.notSet })).toBeInTheDocument()
    for (const { short } of Object.values(goals.options)) expect(pressed(short)).toBe(false)
    expect(screen.queryByRole('group', { name: goals.offer.title })).not.toBeInTheDocument()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('offers new targets next to the current ones, which stay unless they are chosen', async () => {
    const { tap } = await open()
    await tap(goals.options.lose.short)
    const offer = screen.getByRole('group', { name: goals.offer.title })
    expect(offer).toHaveTextContent('2,000 kcal')
    expect(offer).toHaveTextContent('2,350 kcal')
    expect(offer).toHaveTextContent('About 15% below your estimated maintenance of 2,759')
    expect(offer).toHaveTextContent(goals.estimate)
    expect(pressed(useNew)).toBe(false)

    await tap(text.save)
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())
    expect(mocks.update.mock.calls[0]![0]).toMatchObject({ goal: 'lose' })
    expect(mocks.update.mock.calls[0]![0]).not.toHaveProperty('targets')
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('saves the chosen targets with the goal, and refreshes the pages', async () => {
    const { tap } = await open()
    await tap(goals.options.lose.short)
    await userEvent.click(screen.getByRole('button', { name: useNew }))
    await tap(text.save)
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ title: goals.offer.saved }))
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith({
      gender: 'male',
      age: 30,
      height: 180,
      weight: 80,
      activityLevel: 'moderate',
      goal: 'lose',
      targets: { calories: 2350, protein: 130, carbs: 311, fat: 65 },
    })
    expect(mocks.refresh).toHaveBeenCalled()
  })

  it('asks again when the details change after the new targets were chosen', async () => {
    const { tap, setWeight } = await open()
    await tap(goals.options.gain.short)
    await userEvent.click(screen.getByRole('button', { name: useNew }))
    expect(pressed(useNew)).toBe(true)
    await setWeight('85')
    expect(pressed(useNew)).toBe(false)
  })

  it('says that the current targets were typed by hand', async () => {
    mocks.read.mockResolvedValue({
      gender: 'male',
      age: 30,
      height: 180,
      weight: 80,
      activity_level: 'moderate',
      preferences: { customTargets: true },
      target_calories: 2000,
    })
    const { tap } = await open()
    await tap(goals.options.lose.short)
    expect(screen.getByRole('button', { name: /^Keep mine \(custom\)/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers maintenance once weight loss is no longer on offer, and says why', async () => {
    mocks.read.mockResolvedValue({
      gender: 'male',
      age: 30,
      height: 180,
      weight: 62,
      activity_level: 'moderate',
      preferences: { goal: 'lose' },
      target_calories: 2000,
    })
    const { tap, setWeight } = await open()
    expect(pressed(goals.options.lose.short)).toBe(true)
    await setWeight('59')
    expect(screen.queryByRole('button', { name: goals.options.lose.short })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: goals.offer.title })).toHaveTextContent(
      /don't suggest eating less.*keeps your weight steady/
    )
    expect(pressed(goals.options.maintain.short)).toBe(true)
    await tap(text.save)
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ goal: 'maintain', weight: 59 }))
    )
  })

  it('is sent only when it was changed here: a stale page must not erase a newer one', async () => {
    const { tap, setWeight } = await open()
    await setWeight('76')
    await tap(text.save)
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())
    expect(mocks.update.mock.calls[0]![0]).toMatchObject({ weight: 76 })
    expect(mocks.update.mock.calls[0]![0]).not.toHaveProperty('goal')
  })

  it('refreshes the pages when saving new targets got no answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.update.mockRejectedValue(new TypeError('Failed to fetch'))
    const { tap, onOpenChange } = await open()
    await tap(goals.options.lose.short)
    await userEvent.click(screen.getByRole('button', { name: useNew }))
    await tap(text.save)
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1))
    expect(mocks.read).toHaveBeenCalledTimes(2)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('gets no suggestion for extreme details', async () => {
    mocks.read.mockResolvedValue({ gender: 'female', age: 95, height: 140, weight: 45, activity_level: 'sedentary' })
    const { setWeight } = await open()
    await setWeight('30')
    expect(screen.getByText(goals.noSuggestion)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: goals.offer.title })).not.toBeInTheDocument()
  })

  it.each([
    ['missing', null, null],
    ['unknown', 'other', 'extreme'],
  ])(
    'gets no suggestion while sex and activity are %s, and neither is assumed',
    async (_how, gender, activity_level) => {
      mocks.read.mockResolvedValue({
        gender,
        age: 30,
        height: 180,
        weight: 80,
        activity_level,
        preferences: null,
        target_calories: 2000,
      })
      const { tap } = await open()
      const offer = () => screen.queryByRole('group', { name: goals.offer.title })
      expect(pressed(text.male)).toBe(false)
      expect(pressed(text.female)).toBe(false)
      expect(screen.getByLabelText(text.activity)).toHaveDisplayValue(text.activityNotSet)
      await tap(goals.options.lose.short)
      expect(offer()).not.toBeInTheDocument()
      await tap(text.save)
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: goals.chooseFirst }))
      expect(mocks.update).not.toHaveBeenCalled()

      await tap(text.male)
      expect(offer()).not.toBeInTheDocument()
      await userEvent.selectOptions(screen.getByLabelText(text.activity), 'moderate')
      expect(offer()).toHaveTextContent('2,350 kcal')
    }
  )
})

describe('The units', () => {
  const { units } = en
  const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement
  const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed')

  it('are metric for someone who never chose, and switching writes only the choice', async () => {
    const { tap } = await open()
    expect([pressed(units.bodyOptions.metric), pressed('kg')]).toEqual(['true', 'true'])
    await tap(units.bodyOptions.imperial)

    expect(field(units.weightLabel)).toHaveValue(176.4)
    expect([field(units.feet).value, field(units.inches).value]).toEqual(['5', '11'])
    // The gym follows the body until it is chosen.
    expect(pressed('lb')).toBe('true')
    expect(mocks.units.mock.calls).toEqual([[{ bodyUnits: 'imperial' }]])
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('are chosen for the gym on their own', async () => {
    const { tap } = await open()
    await tap('lb')
    expect(mocks.units.mock.calls).toEqual([[{ gymUnit: 'lb' }]])
    expect(field(text.weight)).toHaveValue(80)
    expect(pressed(units.bodyOptions.metric)).toBe('true')
  })

  it('leave stored values exact when something else is saved in pounds', async () => {
    mocks.read.mockResolvedValue({
      gender: 'male',
      age: 30,
      height: 181.3,
      weight: 80.37,
      activity_level: 'moderate',
      preferences: { bodyUnits: 'imperial' },
    })
    const user = userEvent.setup({ delay: null })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsSheet open onOpenChange={vi.fn()} />
      </QueryClientProvider>
    )
    await user.type(await screen.findByLabelText(text.age), '{backspace}1')
    await user.click(screen.getByRole('button', { name: text.save }))
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ age: 31, height: 181.3, weight: 80.37 }))
  })

  it('keep a half-typed weight while they go back and forth', async () => {
    const { tap } = await open()
    await tap(units.bodyOptions.imperial)
    const user = userEvent.setup({ delay: null })
    await user.clear(field(units.weightLabel))
    await user.type(field(units.weightLabel), '13')
    await tap(units.bodyOptions.metric)
    expect(field(text.weight)).toHaveValue(5.9)
    await tap(units.bodyOptions.imperial)
    expect(field(units.weightLabel)).toHaveValue(13)
  })

  it('name the limits in pounds', async () => {
    mocks.update.mockResolvedValue({ success: false, error: 'WEIGHT_INVALID' })
    const { tap } = await open()
    await tap(units.bodyOptions.imperial)
    await tap(text.save)
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: units.imperialErrors.WEIGHT_INVALID })
      )
    )
  })

  it('go back and say so when the switch is not stored', async () => {
    mocks.units.mockResolvedValue({ success: false, error: 'SAVE_FAILED' })
    const { tap } = await open()
    await tap(units.bodyOptions.imperial)
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: units.switchFailed }))
    )
    expect(field(text.weight)).toHaveValue(80)
  })

  /** A database that answers each save only when told to. */
  const slowSaves = () => {
    const stored: UnitChange = {}
    const answers: (() => void)[] = []
    mocks.units.mockImplementation(
      (change: UnitChange) =>
        new Promise((done) =>
          answers.push(() => {
            Object.assign(stored, change)
            done({ success: true })
          })
        )
    )
    const answerNext = async () => {
      await waitFor(() => expect(answers).not.toHaveLength(0))
      await act(async () => answers.shift()!())
    }
    return { stored, answerNext }
  }

  it('show every tap at once and store them in order, so that the last one wins', async () => {
    const { stored, answerNext } = slowSaves()
    const { tap } = await open()
    const { imperial, metric } = units.bodyOptions
    for (const name of [imperial, metric, imperial]) {
      await tap(name)
      expect(pressed(name)).toBe('true')
    }
    expect(mocks.units).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 3; i++) {
      await answerNext()
      expect(pressed(imperial)).toBe('true')
    }
    expect(stored).toEqual({ bodyUnits: 'imperial' })
    expect(mocks.units).toHaveBeenCalledTimes(3)
  })

  it('show body and gym at once when both are switched quickly', async () => {
    const { stored, answerNext } = slowSaves()
    const { tap } = await open()
    await tap(units.bodyOptions.imperial)
    await tap('kg')
    expect([pressed(units.bodyOptions.imperial), pressed('kg')]).toEqual(['true', 'true'])
    await answerNext()
    await answerNext()
    expect([pressed(units.bodyOptions.imperial), pressed('kg')]).toEqual(['true', 'true'])
    expect(stored).toEqual({ bodyUnits: 'imperial', gymUnit: 'kg' })
  })

  it('go back to what is stored when one of two is not, and read it again', async () => {
    const { tap } = await open()
    mocks.units.mockResolvedValueOnce({ success: false, error: 'SAVE_FAILED' })
    let reread = (_: unknown) => {}
    mocks.read.mockReturnValueOnce(new Promise((done) => (reread = done)))
    await tap(units.bodyOptions.imperial)
    await tap('kg')
    await waitFor(() => expect(pressed(units.bodyOptions.metric)).toBe('true'))
    expect(pressed('kg')).toBe('true')
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    // The failed one was stored all the same: what the server has wins.
    expect(mocks.read).toHaveBeenCalledTimes(2)
    await act(async () => reread({ weight: 80, preferences: { bodyUnits: 'imperial', gymUnit: 'kg' } }))
    await waitFor(() => expect(pressed(units.bodyOptions.imperial)).toBe('true'))
  })

  it('take half inches as they are typed, and refuse twelve', async () => {
    const { tap } = await open()
    await tap(units.bodyOptions.imperial)
    const user = userEvent.setup({ delay: null })
    const typeInches = async (keys: string) => {
      await user.clear(field(units.inches))
      await user.type(field(units.inches), keys)
    }
    await typeInches('15')
    expect(screen.getByRole('alert')).toHaveTextContent(units.feetProblems.inches)
    expect(field(units.inches)).toBeInvalid()
    await typeInches('1.5')
    expect(field(units.inches)).toHaveValue('1.5')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await tap(text.save)
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ height: 156, weight: 80 }))
  })
})

it.each([
  ['the own allowance', { left: 3, limit: 5 }, "You're using the demo. AI actions left: 3 of 5. This guest"],
  ['a shared one that is gone', 'used-up', "You're using the demo. Its AI allowance for today is used up. This guest"],
  ['nothing it could not read', null, "You're using the demo. This guest"],
])('tells a demo guest %s', async (_, ai, start) => {
  mocks.demo.mockResolvedValue({ isGuest: true, ai })
  await open()
  expect((await screen.findByText(/using the demo/)).textContent).toContain(start)
})

describe('signing out', () => {
  const unknown = /^Sign out\? If you are using the demo/
  it.each([
    ['could not be read', () => Promise.reject(new Error('Auth is down'))],
    ['is still being read', () => new Promise(() => {})],
  ])('asks first while it %s whether this is a guest', async (_, status) => {
    mocks.demo.mockImplementation(status)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { tap } = await open()
    await tap(text.signOut)
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(unknown))
    expect(signOut).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await tap(text.signOut)
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
    confirm.mockRestore()
  })

  it('asks a guest about the demo, and a member nothing', async () => {
    mocks.demo.mockResolvedValue({ isGuest: true, ai: null })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { tap } = await open()
    await screen.findByRole('button', { name: 'End demo' })
    await tap('End demo')
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Sign out of the demo\?/))
    expect(signOut).not.toHaveBeenCalled()
    cleanup()

    mocks.demo.mockClear().mockResolvedValue({ isGuest: false })
    confirm.mockClear()
    const member = await open()
    await waitFor(() => expect(mocks.demo).toHaveBeenCalled())
    await member.tap(text.signOut)
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })
})
