import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { PlanDay, PlanPreviewPayload } from '@/lib/plans/types'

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

import { UnitsProvider } from '@/components/units/units-context'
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
    const weightInputs = screen.getAllByLabelText('kg')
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
    expect(screen.getByLabelText('kg')).toHaveValue(null)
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

describe('reviewing an adjustment', () => {
  const text = en.plans.detail
  const review = en.planAdjust
  const days = (samplePlan.structure as { days: PlanDay[] }).days
  const adjusted = (change: (week: PlanDay[]) => void, extra: Partial<PlanPreviewPayload> = {}): { success: true; data: PlanPreviewPayload } => {
    const week = structuredClone(days)
    change(week)
    return { success: true, data: { id: 'preview-1', name: 'Upper / Lower', frequency_per_week: 2, days: week, ...extra } }
  }
  const swapRow = (week: PlanDay[]) => {
    week[0]!.exercises[1] = { name: 'Pull-up', sets: 3, reps_min: 5, reps_max: 8, weight: null }
    week[2]!.exercises[0]!.sets = 2
  }
  const open = () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} onConfirm={onConfirm} />)
    const adjust = async (instruction: string) => {
      const trigger = screen.queryByRole('button', { name: text.aiAdjustTrigger })
      if (trigger) await user.click(trigger)
      await user.type(screen.getByPlaceholderText(text.aiPlaceholder), `${instruction}{Enter}`)
    }
    return { user, onConfirm, adjust }
  }
  const linesOn = (day: string) =>
    within(screen.getByRole('list', { name: review.changesOn(day) })).getAllByRole('listitem').map((li) => li.textContent)

  it('sends the week on screen with its weights', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue(adjusted(swapRow))
    await open().adjust('swap rows')
    await waitFor(() => expect(mocks.previewWorkoutPlan).toHaveBeenCalledTimes(1))
    expect(mocks.previewWorkoutPlan.mock.calls[0]![0]).toEqual({
      instruction: 'swap rows',
      current: { planId: 'plan-1', name: 'Upper / Lower', days },
    })
  })

  it('shows what changed on each day, and nothing on the days that stay', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue(adjusted(swapRow, { name: 'Pull focus' }))
    await open().adjust('swap rows')
    expect(await screen.findByText(review.summary(2))).toBeInTheDocument()
    expect(linesOn('Mon')).toEqual(['New Pull-up 3 × 5–8', 'Removed Row'])
    expect(linesOn('Wed')).toEqual(['Changed Squat 4 × 5 · 100 kg → 2 × 5 · 100 kg'])
    expect(screen.getAllByRole('list', { name: /^Changes on/ })).toHaveLength(2)
    expect(screen.getByText(review.newName('Pull focus'))).toBeInTheDocument()
    expect(screen.getByText(review.weightNote)).toBeInTheDocument()
  })

  it('says that the preview is updated inside the sheet, not in a toast over its title or Apply', async () => {
    mocks.previewWorkoutPlan.mockResolvedValueOnce(adjusted(swapRow))
    const { adjust } = open()
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await adjust('swap rows')
    await waitFor(() => expect(status).toHaveTextContent(text.previewGenerated))

    // Told again for the next one, even though the words are the same.
    let answer!: (value: unknown) => void
    mocks.previewWorkoutPlan.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await adjust('and fewer sets')
    expect(status).toHaveTextContent(text.aiAdjusting)
    answer(adjusted((week) => { week[0]!.exercises[0]!.sets = 1 }))
    await waitFor(() => expect(status).toHaveTextContent(text.previewGenerated))
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it.each([
    ['fails', { success: false, error: 'AI_UNAVAILABLE' }, [text.aiFailed, en.errors.AI_UNAVAILABLE!]],
    ['changes nothing', null, [review.noChange, review.noChangeDesc]],
  ])('says so in the sheet when a request %s, first or after a preview', async (_what, answer, words) => {
    const { adjust, user } = open()
    const status = screen.getByRole('status')
    const next = () =>
      mocks.previewWorkoutPlan.mockImplementationOnce(async ({ current }) =>
        answer ?? { success: true, data: { ...current, id: 'same', frequency_per_week: 2 } }
      )
    const said = async () => {
      for (const word of words) await waitFor(() => expect(status).toHaveTextContent(word))
      expect(status).not.toHaveTextContent(text.previewGenerated)
    }
    next()
    await adjust('swap rows')
    await said()
    expect(screen.getByRole('button', { name: text.save })).toBeInTheDocument()

    mocks.previewWorkoutPlan.mockResolvedValueOnce(adjusted(swapRow))
    await user.click(screen.getByRole('button', { name: text.aiAdjust }))
    await waitFor(() => expect(status).toHaveTextContent(text.previewGenerated))
    expect(status).not.toHaveTextContent(words[0]!)

    next()
    await adjust('once more')
    await said()
    // The preview before it is still there to apply.
    expect(screen.getByText(review.summary(2))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.applyPlan })).toBeEnabled()
    expect(mocks.toast).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: text.discard }))
    expect(status).toBeEmptyDOMElement()
  })

  it('adjusts again from the preview, with a weight filled in there, and keeps comparing with the saved plan', async () => {
    mocks.previewWorkoutPlan.mockResolvedValueOnce(adjusted(swapRow))
    const { user, adjust, onConfirm } = open()
    await adjust('swap rows')
    await user.click(await screen.findByRole('button', { name: text.editDayAria('Upper') }))
    await user.type(screen.getAllByLabelText('kg')[1]!, '10')

    mocks.previewWorkoutPlan.mockImplementationOnce(async ({ current }) => ({
      success: true,
      data: { ...current, id: 'preview-2', days: current.days.map((d: PlanDay, i: number) => (i === 2 ? { ...d, name: 'Legs' } : d)) },
    }))
    await adjust('call Wednesday Legs')
    await waitFor(() => expect(mocks.previewWorkoutPlan).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(review.wasCalled)).toBeInTheDocument()
    expect(linesOn('Mon')).toEqual(['New Pull-up 3 × 5–8 · 10 kg', 'Removed Row'])

    await user.click(screen.getByRole('button', { name: text.applyPlan }))
    expect(onConfirm.mock.calls[0]![0]).toMatchObject({ id: 'preview-1' })
    expect(onConfirm.mock.calls[0]![0].days[0].exercises[1].weight).toBe(10)
  })

  it.each<[string, (week: PlanDay[]) => void, Partial<PlanPreviewPayload>, number]>([
    ['reps', (week) => { week[0]!.exercises[0]!.reps_max = 20 }, {}, 1],
    ['the plan name', () => {}, { name: 'Lighter bench' }, 0],
  ])('says that weights stay when a request for lighter weights only changes %s', async (_what, change, extra, count) => {
    mocks.previewWorkoutPlan.mockResolvedValue(adjusted(change, extra))
    await open().adjust('make bench lighter')
    expect(await screen.findByText('AI does not change weights. Tap a day to edit them or add missing ones.')).toBeInTheDocument()
    expect(screen.getByText(review.summary(count))).toBeInTheDocument()
  })

  it('shows a weight that got lost in a move', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue(
      adjusted((week) => {
        const [squat] = week[2]!.exercises.splice(0, 1)
        week[0]!.exercises.push({ ...squat!, weight: null })
        week[2] = { name: 'Rest', rest_day: true, exercises: [] }
      })
    )
    await open().adjust('squat on Monday')
    await screen.findByText(review.weightNote)
    expect(linesOn('Mon')).toEqual(['From Wed Squat 4 × 5 · 100 kg → 4 × 5'])
  })

  it('says so when the AI changed nothing, and keeps the request', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue(adjusted(() => {}))
    await open().adjust('bench 65 kg')
    expect(await screen.findByText(review.noChange)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(text.aiPlaceholder)).toHaveValue('bench 65 kg')
    expect(screen.getByRole('button', { name: text.save })).toBeInTheDocument()
  })

  it('does not send a request that is too long', async () => {
    const { user } = open()
    await user.click(screen.getByRole('button', { name: text.aiAdjustTrigger }))
    await user.click(screen.getByPlaceholderText(text.aiPlaceholder))
    await user.paste('x'.repeat(1200))
    expect(screen.getByText(review.tooLong(1200, 1000))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.aiAdjust })).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(mocks.previewWorkoutPlan).not.toHaveBeenCalled()
  })
})

it('shows and takes planned weights in the gym unit, and saves the untouched ones as stored', async () => {
  const user = userEvent.setup({ delay: null })
  render(
    <UnitsProvider choice={{ body: 'imperial', gym: null }}>
      <PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSaved={vi.fn()} />
    </UnitsProvider>
  )
  await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
  const [bench, row] = screen.getAllByLabelText('lb')
  expect(bench).toHaveValue(130)
  await user.clear(row!)
  await user.type(row!, '100')
  await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
  await waitFor(() => expect(mocks.updatePlanStructure).toHaveBeenCalledTimes(1))
  const [benchSaved, rowSaved] = mocks.updatePlanStructure.mock.calls[0]![1].days[0].exercises
  expect(benchSaved.weight).toBe(60)
  expect(rowSaved.weight).toBeCloseTo(45.359237, 9)
})
