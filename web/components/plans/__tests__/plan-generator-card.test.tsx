import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { generate, toast } = vi.hoisted(() => ({ generate: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ generateWorkoutPlan: generate }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

import { CoachProvider } from '@/components/ai-chat/coach-context'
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

/** The clock of the card, so that a test decides how much later a tap comes. */
let now: number
const later = (ms: number) => (now += ms)
beforeEach(() => {
  now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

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
      expect(toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: text.failed,
        description: en.errors.NO_ANSWER,
      })
    )
    expect(goal()).toHaveValue('get strong')
    expect(submit()).toBeEnabled()
    // The plan may be there all the same: show what the server has.
    expect(onGenerated).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['no answer came', lost, text.failed],
    [
      'the plan is not active',
      async () => ({ success: false, error: 'PLAN_NOT_ACTIVE' }),
      en.resilience.planInactiveTitle,
    ],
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

  it('C7: makes no plan for a question, and sends it on to the coach', async () => {
    generate.mockResolvedValueOnce({ success: true, noPlan: { kind: 'question' } })
    const user = userEvent.setup({ delay: null })
    render(
      <CoachProvider>
        <PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />
      </CoachProvider>
    )
    await user.type(goal(), 'what should I eat before the gym?')
    await user.click(submit())
    expect(await screen.findByText(en.planAdjust.noPlan.question.title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.planAdjust.askCoach })).toBeInTheDocument()
    expect(onGenerated).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    await waitFor(() => expect(goal()).toBeEnabled())
    await user.type(goal(), ' 3 days')
    expect(screen.queryByText(en.planAdjust.noPlan.question.title)).not.toBeInTheDocument()
  })

  it('C6: says with the new plan what was not done', async () => {
    generate.mockResolvedValueOnce({
      success: true,
      data: { id: 'p1', name: 'Strong', frequency_per_week: 6 },
      notes: { notDone: [{ what: '7 days', why: 'one rest day stays' }], weights: [] },
    })
    await ask()
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: text.generated,
          description: expect.stringContaining('Not done: 7 days: one rest day stays'),
        })
      )
    )
  })

  it.each<[string, { exercise: string; weight: number }[], string]>([
    [
      'each one',
      [
        { exercise: 'Back Squat', weight: 100 },
        { exercise: 'Bench Press', weight: 60 },
      ],
      'Weights you named: Back Squat at 100 kg; Bench Press at 60 kg.',
    ],
    [
      'the same weight once',
      [
        { exercise: 'Row', weight: 40 },
        { exercise: 'Curl', weight: 20 },
        { exercise: 'Press', weight: 40 },
      ],
      'Weights you named: Row and Press at 40 kg; Curl at 20 kg.',
    ],
    [
      'many, with the weight still there',
      ['A', 'B', 'C', 'D', 'E'].map((exercise) => ({ exercise, weight: 20 })),
      'Weights you named: A, B, C and 2 more at 20 kg.',
    ],
  ])('names the weights it took from the request: %s', async (_what, taken, line) => {
    generate.mockResolvedValueOnce({
      success: true,
      data: { id: 'p1', name: 'Strong', frequency_per_week: 3 },
      notes: { notDone: [], weights: [], taken },
    })
    await ask()
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: text.generated,
          className: 'whole',
          description: expect.stringContaining(line),
        })
      )
    )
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
    later(1000)
    await user.click(submit())
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ goalText: `${second}, dumbbells` }))
  })

  it('opens with the goal picked before it, ready to generate', () => {
    render(<PlanGeneratorCard autoFocus initialGoal="Run far" onGenerated={onGenerated} onManual={vi.fn()} />)
    expect(goal()).toHaveValue('Run far')
    expect(submit()).toHaveFocus()
    expect(generate).not.toHaveBeenCalled()
  })

  it('does not take the taps that follow picking a goal for Generate or for the manual editor', async () => {
    const user = userEvent.setup({ delay: null })
    const onManual = vi.fn()
    render(<PlanGeneratorCard autoFocus initialGoal="Run far" onGenerated={onGenerated} onManual={onManual} />)
    // Each tap of a burst counts from the one before.
    for (const gap of [80, 300, 300]) {
      later(gap)
      await user.click(submit())
      await user.click(screen.getByRole('button', { name: text.orManual }))
    }
    expect(generate).not.toHaveBeenCalled()
    expect(onManual).not.toHaveBeenCalled()

    later(600)
    await user.click(submit())
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ goalText: 'Run far' }))
  })

  it('does not take a second tap on a goal in the card for Generate', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: text.startGoals[0] }))
    later(200)
    await user.click(submit())
    await user.type(goal(), '{Enter}')
    expect(generate).not.toHaveBeenCalled()
  })

  it('does not take a held Enter for a press, however long it is held', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanGeneratorCard autoFocus initialGoal="Run far" onGenerated={onGenerated} onManual={vi.fn()} />)
    later(5000)
    // `false`: the browser does not turn the key into a click on the button.
    expect(fireEvent.keyDown(submit(), { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.keyDown(goal(), { key: 'Enter', repeat: true })
    expect(generate).not.toHaveBeenCalled()
    await user.type(goal(), '{Enter}')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('offers its goals only while they replace nothing the user wrote, and shows the chosen one', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanGeneratorCard onGenerated={onGenerated} onManual={vi.fn()} />)
    const start = (n: number) => screen.queryByRole('button', { name: text.startGoals[n] })
    await user.click(start(0)!)
    expect(start(0)).toHaveAttribute('aria-pressed', 'true')
    expect(start(1)).toHaveAttribute('aria-pressed', 'false')
    await user.type(goal(), ', bad knee')
    expect(start(0)).not.toBeInTheDocument()
    await user.clear(goal())
    expect(start(0)).toHaveAttribute('aria-pressed', 'false')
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
