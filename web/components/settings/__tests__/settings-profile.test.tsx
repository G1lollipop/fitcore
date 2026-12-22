import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { SettingsSheet } from '../settings-sheet'

const mocks = vi.hoisted(() => ({ push: vi.fn(), update: vi.fn(), toast: vi.fn(), read: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('@/app/actions/onboarding', () => ({
  getUserSettings: mocks.read,
}))
vi.mock('@/app/actions/settings', () => ({ updateUserSettings: mocks.update }))
vi.mock('@/app/actions/demo', () => ({ getDemoStatus: async () => ({ isGuest: false }) }))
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
  mocks.update.mockReset().mockResolvedValue({ success: true })
  mocks.read.mockReset().mockResolvedValue({
    gender: 'male',
    age: 30,
    height: 180,
    weight: 80,
    activity_level: 'moderate',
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

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: text.saveFailed }))
    )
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
