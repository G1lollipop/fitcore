import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { generate, setCurrent, toast } = vi.hoisted(() => ({ generate: vi.fn(), setCurrent: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ generateWorkoutPlan: generate }))
vi.mock('@/app/actions/plans', () => ({ setCurrentPlan: setCurrent }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

import { PlanGeneratorCard } from '../plan-generator-card'

const text = en.plans.ai
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const goal = () => screen.getByLabelText(text.title)
const submit = () => screen.getByRole('button', { name: text.generate })
const onGenerated = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  generate.mockResolvedValue({ success: true, data: { id: 'p1', name: 'Strong', frequency_per_week: 3 } })
  setCurrent.mockResolvedValue({ success: true })
})

async function ask() {
  const user = userEvent.setup({ delay: null })
  render(<PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />)
  await user.type(goal(), 'get strong')
  await user.click(submit())
  return user
}

describe('PlanGeneratorCard', () => {
  it('keeps the page and the goal when the request gets no answer', async () => {
    generate.mockImplementationOnce(lost)
    await ask()
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ variant: 'destructive', title: text.failed, description: en.errors.NO_ANSWER })
    )
    expect(goal()).toHaveValue('get strong')
    expect(submit()).toBeEnabled()
  })

  it('does not ask the AI for a second plan when only making it current failed', async () => {
    setCurrent.mockImplementationOnce(lost)
    const user = await ask()
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: en.resilience.planInactiveTitle }))
    )
    expect(onGenerated).not.toHaveBeenCalled()

    await user.click(submit())
    await waitFor(() => expect(onGenerated).toHaveBeenCalledTimes(1))
    expect(generate).toHaveBeenCalledTimes(1)
    expect(setCurrent.mock.calls).toEqual([['p1'], ['p1']])
  })
})
