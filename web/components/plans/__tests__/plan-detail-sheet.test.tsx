import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanPreviewPayload } from '@/lib/plans/types'

const mocks = vi.hoisted(() => ({
  updatePlanStructure: vi.fn(),
  previewWorkoutPlan: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/plans', () => ({
  updatePlanStructure: mocks.updatePlanStructure,
}))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: mocks.previewWorkoutPlan,
}))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: vi.fn() }),
}))

import { PlanDetailSheet, type DetailPlan } from '../plan-detail-sheet'

function createDataTransfer() {
  const store = new Map<string, string>()
  return {
    effectAllowed: 'none',
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? '',
  }
}

const samplePlan: DetailPlan = {
  id: 'plan-1',
  name: 'Upper / Lower',
  structure: {
    days: [
      {
        name: 'Upper',
        rest_day: false,
        exercises: [
          { name: 'Bench', sets: 3, reps_min: 8, reps_max: 12, weight: 60 },
          { name: 'Row', sets: 0, reps_min: null, reps_max: 10, weight: 0 },
        ],
      },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Lower', rest_day: false, exercises: [{ name: 'Squat', sets: 4, reps_min: 5, reps_max: 5, weight: 100 }] },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
    ],
  },
}

beforeEach(() => {
  mocks.updatePlanStructure.mockReset().mockResolvedValue({ success: true })
  mocks.previewWorkoutPlan.mockReset()
  mocks.toast.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('PlanDetailSheet characterization', () => {
  it('uses null for blank numbers and preserves 0 values and weight when saving', async () => {
    const user = userEvent.setup({ delay: null })
    const onSaved = vi.fn()
    const onOpenChange = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={onOpenChange} onSaved={onSaved} />)

    // Open Day 1 (Upper) and clear Bench's weight while leaving Row's sets='0' and reps_min='' intact.
    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
    const weightInputs = screen.getAllByLabelText(en.plans.detail.weightShort)
    await user.clear(weightInputs[0]!)
    const setsInputs = screen.getAllByLabelText(en.plans.detail.setsShort)
    expect(setsInputs[1]).toHaveValue(0)

    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() => expect(mocks.updatePlanStructure).toHaveBeenCalledTimes(1))
    expect(mocks.updatePlanStructure.mock.calls[0]![0]).toBe('plan-1')
    expect(mocks.updatePlanStructure.mock.calls[0]![1].days[0]).toEqual({
      name: 'Upper',
      rest_day: false,
      exercises: [
        { name: 'Bench', sets: 3, reps_min: 8, reps_max: 12, weight: null },
        { name: 'Row', sets: 0, reps_min: null, reps_max: 10, weight: 0 },
      ],
    })
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('reorders exercises by drag and drop and toggles rest days', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
    const handles = screen.getAllByRole('button', { name: en.plans.detail.dragToReorder })
    const row0 = handles[0]!.closest('[draggable="true"]')!
    const row1 = handles[1]!.closest('[draggable="true"]')!
    const dt = createDataTransfer()
    fireEvent.dragStart(row0, { dataTransfer: dt })
    fireEvent.dragOver(row1, { dataTransfer: dt })
    fireEvent.drop(row1, { dataTransfer: dt })

    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() => expect(mocks.updatePlanStructure).toHaveBeenCalledTimes(1))
    expect(
      mocks.updatePlanStructure.mock.calls[0]![1].days[0].exercises.map((e: { name: string }) => e.name)
    ).toEqual(['Row', 'Bench'])

    // Toggle rest off on a rest day adds one blank row with 3/8/12 and empty weight.
    await user.click(screen.getAllByRole('button', { name: en.plans.detail.editDayAria('Rest') })[0]!)
    await user.click(screen.getByRole('checkbox'))
    expect(screen.getByLabelText(en.plans.detail.setsShort)).toHaveValue(3)
    expect(screen.getByLabelText(en.plans.detail.weightShort)).toHaveValue(null)
  })

  it('shows seven lines, says rest once per rest day, and opens one day in place', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(7)
    expect(screen.getAllByText('Rest')).toHaveLength(5)
    expect(screen.queryByText(en.plans.detail.restDay)).not.toBeInTheDocument()

    const upper = screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') })
    await user.click(upper)
    expect(upper).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByLabelText(en.plans.detail.exerciseName).map((i) => (i as HTMLInputElement).value)).toEqual([
      'Bench',
      'Row',
    ])
    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Lower') }))
    expect(upper).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByLabelText(en.plans.detail.exerciseName)).toHaveValue('Squat')
  })

  it('marks today using the America/Chicago weekday around UTC midnight', () => {
    // 2026-07-06T03:00:00Z is Monday 03:00 UTC, but Sunday 22:00 CDT (index 6 = Rest).
    vi.setSystemTime(new Date('2026-07-06T03:00:00Z'))
    const { unmount } = render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} />)
    const todayRow = () => screen.getAllByRole('listitem').findIndex((li) => li.querySelector('[aria-current="date"]'))
    expect(todayRow()).toBe(6)
    unmount()

    // 2026-07-06T06:00:00Z is Monday 01:00 CDT (index 0 = Upper).
    vi.setSystemTime(new Date('2026-07-06T06:00:00Z'))
    render(<PlanDetailSheet plan={{ ...samplePlan, id: 'plan-2' }} onOpenChange={vi.fn()} onSaved={vi.fn()} />)
    expect(todayRow()).toBe(0)
  })

  it('titles an adjusted plan with its name before it is applied, since safety advice is put there', async () => {
    const name = 'Check with a physio first: Easy legs'
    mocks.previewWorkoutPlan.mockResolvedValue({
      success: true,
      data: {
        name,
        frequency_per_week: 1,
        days: [{ name: 'Walk', rest_day: false, exercises: [{ name: 'Easy walking', sets: 1, reps_min: 1, reps_max: 1, weight: null }] }],
      },
    })
    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} onConfirm={onConfirm} />)

    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjustTrigger }))
    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'my knee hurts')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))

    expect(await screen.findByRole('heading', { name })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.plans.detail.applyPlan })).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('supports repeated same-name AI adjustments, edited preview Apply, Discard, and failed save recovery', async () => {
    const previewA: PlanPreviewPayload = {
      name: 'Upper / Lower',
      frequency_per_week: 1,
      days: [
        { name: 'Push A', rest_day: false, exercises: [{ name: 'OHP', sets: 3, reps_min: 6, reps_max: 8, weight: 40 }] },
        { name: 'Rest', rest_day: true, exercises: [] },
        { name: 'Rest', rest_day: true, exercises: [] },
        { name: 'Rest', rest_day: true, exercises: [] },
        { name: 'Rest', rest_day: true, exercises: [] },
        { name: 'Rest', rest_day: true, exercises: [] },
        { name: 'Rest', rest_day: true, exercises: [] },
      ],
    }
    const previewB: PlanPreviewPayload = {
      ...previewA,
      days: previewA.days.map((d, i) =>
        i === 0 ? { ...d, name: 'Push B', exercises: [{ name: 'Incline DB', sets: 4, reps_min: 8, reps_max: 12, weight: 30 }] } : d
      ),
    }
    mocks.previewWorkoutPlan
      .mockResolvedValueOnce({ success: true, data: previewA })
      .mockResolvedValueOnce({ success: true, data: previewB })

    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={onOpenChange} onSaved={vi.fn()} onConfirm={onConfirm} />)

    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjustTrigger }))
    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'make day 1 push')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))
    await waitFor(() => expect(screen.getByText('Push A')).toBeInTheDocument())

    // Second adjustment keeping the exact same plan name replaces previewA with previewB.
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjustTrigger }))
    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'swap to incline')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))
    await waitFor(() => expect(screen.getByText('Push B')).toBeInTheDocument())

    // Edit day 1 inside previewB and Apply -> sends recomputed frequency and edited exercises.
    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Push B') }))
    await user.click(screen.getByRole('button', { name: en.plans.detail.applyPlan }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0].days[0].name).toBe('Push B')
    expect(onConfirm.mock.calls[0]![0].frequency_per_week).toBe(1)

    // Discard returns to original plan when plan prop exists.
    await user.click(screen.getByRole('button', { name: en.plans.detail.discard }))
    expect(screen.getByText('Upper')).toBeInTheDocument()

    // Failed save keeps sheet open and shows toast.
    mocks.updatePlanStructure.mockResolvedValueOnce({ success: false, error: 'SAVE_FAILED' })
    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: en.plans.detail.saveFailed,
        description: en.errors.SAVE_FAILED,
      })
    )
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
