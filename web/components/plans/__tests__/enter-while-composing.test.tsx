import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({ generateWorkoutPlan: ask, previewWorkoutPlan: ask }))
vi.mock('@/app/actions/plans', () => ({ updatePlanStructure: vi.fn() }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

import { PlanDetailSheet } from '../plan-detail-sheet'
import { PlanGeneratorCard } from '../plan-generator-card'

const rest = { name: 'Rest', rest_day: true, exercises: [] }
const plan = { id: 'p1', name: 'Strong', structure: { days: Array.from({ length: 7 }, () => rest) } }

beforeEach(() => {
  ask.mockReset().mockResolvedValue({ success: false, error: 'AI_UNAVAILABLE' })
})

describe.each([
  [
    'the goal of a new plan',
    async () => {
      render(<PlanGeneratorCard onGenerated={vi.fn()} onManual={vi.fn()} />)
      return screen.getByLabelText(en.plans.ai.title)
    },
  ],
  [
    'a change to the plan',
    async () => {
      render(<PlanDetailSheet plan={plan} onOpenChange={vi.fn()} onSaved={vi.fn()} />)
      await userEvent.click(screen.getByRole('button', { name: en.plans.detail.aiAdjustTrigger }))
      return screen.getByLabelText(en.plans.detail.aiTitle)
    },
  ],
])('Enter in the box for %s', (_, open) => {
  it.each([
    ['says it is composing', { isComposing: true }],
    // Safari ends the composition before it reports the key.
    ['only sends key code 229', { keyCode: 229 }],
  ])('chooses a word and asks nothing when the browser %s', async (_, key) => {
    const box = await open()
    fireEvent.change(box, { target: { value: '每周三次，增肌' } })
    fireEvent.keyDown(box, { key: 'Enter', ...key })
    expect(ask).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13 })
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
  })
})
