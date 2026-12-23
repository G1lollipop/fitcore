import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { generate, toast } = vi.hoisted(() => ({ generate: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ generateWorkoutPlan: generate }))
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
    // The plan may be there all the same: show what the server has.
    expect(onGenerated).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['no answer came', lost, text.failed],
    ['the plan is not active', async () => ({ success: false, error: 'PLAN_NOT_ACTIVE' }), en.resilience.planInactiveTitle],
  ])('tries again for the same plan when %s, and for a new one after success', async (_why, reply, title) => {
    generate.mockImplementationOnce(reply)
    const user = await ask()
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', title })))
    await user.click(submit())
    await waitFor(() => expect(goal()).toHaveValue(''))
    // The field opens again a moment after it is emptied.
    await waitFor(() => expect(goal()).toBeEnabled())
    await user.type(goal(), 'get fast')
    await user.click(submit())
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(3))

    const ids = generate.mock.calls.map(([input]) => input.id)
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
  })

  it('uses another id for another goal, and says which request it replaces', async () => {
    generate.mockImplementationOnce(lost).mockImplementationOnce(lost)
    const user = await ask()
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.type(goal(), ' fast')
    await user.click(submit())
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.type(goal(), '{Backspace>5/}')
    await user.click(submit())
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(3))

    const [first, second, third] = generate.mock.calls.map(([input]) => input)
    expect(second.id).not.toBe(first.id)
    expect(second.replaces).toEqual([first.id])
    expect(third).toEqual({ goalText: 'get strong', id: first.id, replaces: [second.id] })
  })

  it('writes a goal that is tapped into the request, and asks the AI only on Generate', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />)
    const [first, second] = text.startGoals
    await user.click(screen.getByRole('button', { name: first }))
    expect(goal()).toHaveValue(first)
    await waitFor(() => expect(submit()).toHaveFocus())
    await user.click(screen.getByRole('button', { name: second }))
    expect(goal()).toHaveValue(second)
    expect(generate).not.toHaveBeenCalled()
    await user.type(goal(), ', dumbbells')
    await user.click(submit())
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ goalText: `${second}, dumbbells` }))
  })

  it('opens with the goal picked before it, ready to generate', () => {
    render(<PlanGeneratorCard autoFocus initialGoal="Run far" onGenerated={onGenerated} onManual={vi.fn()} />)
    expect(goal()).toHaveValue('Run far')
    expect(submit()).toHaveFocus()
    expect(generate).not.toHaveBeenCalled()
  })

  it('says how much too long a goal is instead of sending it', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />)
    await user.click(goal())
    await user.paste('x'.repeat(1001))
    expect(screen.getByText(en.planAdjust.tooLong(1001, 1000))).toBeInTheDocument()
    expect(submit()).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(generate).not.toHaveBeenCalled()

    await user.keyboard('{Backspace}')
    expect(submit()).toBeEnabled()
  })
})
