import { useEffect } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { NoPlan, PlanDay, PlanNotes, PlanPreviewPayload } from '@/lib/plans/types'

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  previewWorkoutPlan: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: mocks.previewWorkoutPlan,
}))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: vi.fn() }),
}))

import { CoachProvider, useCoach } from '@/components/ai-chat/coach-context'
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
      {
        name: 'Lower',
        rest_day: false,
        exercises: [{ name: 'Squat', sets: 4, reps_min: 5, reps_max: 5, weight: 100 }],
      },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
      { name: 'Rest', rest_day: true, exercises: [] },
    ],
  },
}

beforeEach(() => {
  // A Thursday, a rest day in this plan: the sheet lists today's exercises on a training day.
  vi.setSystemTime('2026-07-09T18:00:00Z')
  mocks.save.mockReset().mockResolvedValue(true)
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
    const onOpenChange = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={onOpenChange} onSave={mocks.save} />)

    // Open Day 1 (Upper) and clear Bench's weight while leaving Row's sets='0' and reps_min='' intact.
    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
    const weightInputs = screen.getAllByLabelText('kg')
    await user.clear(weightInputs[0]!)
    const setsInputs = screen.getAllByLabelText(en.plans.detail.setsShort)
    expect(setsInputs[1]).toHaveValue(0)

    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]![1].days[0]).toEqual({
      name: 'Upper',
      rest_day: false,
      exercises: [
        { name: 'Bench', sets: 3, reps_min: 8, reps_max: 12, weight: null },
        { name: 'Row', sets: 0, reps_min: null, reps_max: 10, weight: 0 },
      ],
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  describe('before saving', () => {
    const text = en.plans.detail
    const openLower = async () => {
      const user = userEvent.setup({ delay: null })
      render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />)
      const day = () => user.click(screen.getByRole('button', { name: text.editDayAria('Lower') }))
      await day()
      const type = async (field: HTMLElement, value: string) => {
        await user.clear(field)
        if (value) await user.type(field, value)
      }
      const save = () => user.click(screen.getByRole('button', { name: text.save }))
      return { user, type, save, day }
    }

    it('says at each field what cannot be planned, also in a day that was closed', async () => {
      const { type, save, day } = await openLower()
      await type(screen.getByLabelText(text.setsShort), '201')
      await type(screen.getByLabelText(text.fewestReps('Squat')), '15')
      await type(screen.getByLabelText(text.mostReps('Squat')), '3')
      await type(screen.getByLabelText('kg'), '9999')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await day()
      await save()
      expect(mocks.save).not.toHaveBeenCalled()
      const { problem } = text
      for (const line of [problem.sets(200), problem.reps(10_000), problem.weight(2000, 'kg')]) {
        expect(screen.getByRole('alert')).toHaveTextContent(line)
      }
      for (const name of [text.setsShort, text.mostReps('Squat'), 'kg']) {
        expect(screen.getByLabelText(name)).toBeInvalid()
      }

      await type(screen.getByLabelText(text.setsShort), '5')
      await type(screen.getByLabelText(text.fewestReps('Squat')), '3')
      await type(screen.getByLabelText('kg'), '100')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await save()
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    })

    it('does not delete an exercise whose name was cleared', async () => {
      const { user, type, save } = await openLower()
      await type(screen.getByLabelText(text.exerciseName), '')
      await save()
      expect(mocks.save).not.toHaveBeenCalled()
      expect(screen.getByLabelText(text.exerciseName)).toHaveAccessibleDescription(text.problem.name)
      await user.type(screen.getByLabelText(text.exerciseName), 'Front Squat')
      await save()
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]![1].days[2].exercises).toEqual([
        { name: 'Front Squat', sets: 4, reps_min: 5, reps_max: 5, weight: 100 },
      ])
    })

    it('leaves out a new row that nobody filled in, but not one with a number', async () => {
      const { user, type, save } = await openLower()
      await user.click(screen.getByRole('button', { name: text.addExercise }))
      await user.click(screen.getByRole('button', { name: text.addExercise }))
      await type(screen.getAllByLabelText('kg')[2]!, '40')
      await type(screen.getAllByLabelText('kg')[0]!, '105')
      await save()
      expect(mocks.save).not.toHaveBeenCalled()
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      await user.click(screen.getAllByRole('button', { name: text.deleteExercise('') })[1]!)
      await save()
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]![1].days[2].exercises).toHaveLength(1)
    })
  })

  it('reorders exercises by drag and drop and toggles rest days', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />)

    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
    const handles = screen.getAllByRole('button', { name: en.plans.detail.dragToReorder })
    const row0 = handles[0]!.closest('[draggable="true"]')!
    const row1 = handles[1]!.closest('[draggable="true"]')!
    const dt = createDataTransfer()
    fireEvent.dragStart(row0, { dataTransfer: dt })
    fireEvent.dragOver(row1, { dataTransfer: dt })
    fireEvent.drop(row1, { dataTransfer: dt })

    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]![1].days[0].exercises.map((e: { name: string }) => e.name)).toEqual([
      'Row',
      'Bench',
    ])

    // Toggle rest off on a rest day adds one blank row with 3/8/12 and empty weight.
    await user.click(screen.getAllByRole('button', { name: en.plans.detail.editDayAria('Rest') })[0]!)
    await user.click(screen.getByRole('checkbox'))
    expect(screen.getByLabelText(en.plans.detail.setsShort)).toHaveValue(3)
    expect(screen.getByLabelText('kg')).toHaveValue(null)
  })

  it('shows seven lines, says rest once per rest day, and opens one day in place', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />)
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
    const { unmount } = render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />)
    const todayRow = () => screen.getAllByRole('listitem').findIndex((li) => li.querySelector('[aria-current="date"]'))
    expect(todayRow()).toBe(6)
    unmount()

    // 2026-07-06T06:00:00Z is Monday 01:00 CDT (index 0 = Upper).
    vi.setSystemTime(new Date('2026-07-06T06:00:00Z'))
    render(<PlanDetailSheet plan={{ ...samplePlan, id: 'plan-2' }} onOpenChange={vi.fn()} onSave={mocks.save} />)
    expect(todayRow()).toBe(0)
  })

  it('titles an adjusted plan with its name before it is applied, since safety advice is put there', async () => {
    const name = 'Check with a physio first: Easy legs'
    mocks.previewWorkoutPlan.mockResolvedValue({
      success: true,
      data: {
        name,
        frequency_per_week: 1,
        days: [
          {
            name: 'Walk',
            rest_day: false,
            exercises: [{ name: 'Easy walking', sets: 1, reps_min: 1, reps_max: 1, weight: null }],
          },
        ],
      },
    })
    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} onConfirm={onConfirm} />)

    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'my knee hurts')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))

    expect(await screen.findByRole('heading', { name })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.plans.detail.applyPlan })).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('keeps what it shows until it is gone, and its buttons do nothing more', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue({
      success: true,
      data: { name: 'New name', frequency_per_week: 1, days: [{ name: 'Walk', rest_day: false, exercises: [] }] },
    })
    const user = userEvent.setup({ delay: null })
    const sheet = (plan: DetailPlan | null) => (
      <PlanDetailSheet plan={plan} onOpenChange={vi.fn()} onSave={mocks.save} onConfirm={vi.fn()} />
    )
    // jsdom has no animations; with one running, the sheet stays on the page while it closes.
    const real = window.getComputedStyle.bind(window)
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      Object.defineProperty(real(element, pseudo), 'animationName', {
        get: () => ((element as HTMLElement).dataset.state === 'closed' ? 'exit' : 'enter'),
      })
    )
    const { rerender } = render(sheet(samplePlan))
    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'walk')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))
    await screen.findByRole('heading', { name: 'New name' })
    const box = screen.getByRole('dialog')
    const shown = box.textContent
    try {
      rerender(sheet(null))
      expect(box).toBeInTheDocument()
      expect(box).toHaveAttribute('data-state', 'closed')
      expect(box.textContent).toBe(shown)
      expect(box).toHaveAttribute('inert')
    } finally {
      style.mockRestore()
    }
    // Opened again, it shows the plan as saved.
    rerender(sheet(samplePlan))
    expect(screen.getByRole('heading', { name: samplePlan.name })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).not.toHaveAttribute('inert')
  })

  it('supports repeated same-name AI adjustments, edited preview Apply, Discard, and failed save recovery', async () => {
    const previewA: PlanPreviewPayload = {
      name: 'Upper / Lower',
      frequency_per_week: 1,
      days: [
        {
          name: 'Push A',
          rest_day: false,
          exercises: [{ name: 'OHP', sets: 3, reps_min: 6, reps_max: 8, weight: 40 }],
        },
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
        i === 0
          ? {
              ...d,
              name: 'Push B',
              exercises: [{ name: 'Incline DB', sets: 4, reps_min: 8, reps_max: 12, weight: 30 }],
            }
          : d
      ),
    }
    mocks.previewWorkoutPlan
      .mockResolvedValueOnce({ success: true, data: previewA })
      .mockResolvedValueOnce({ success: true, data: previewB })

    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={onOpenChange} onSave={mocks.save} onConfirm={onConfirm} />)

    await user.type(screen.getByPlaceholderText(en.plans.detail.aiPlaceholder), 'make day 1 push')
    await user.click(screen.getByRole('button', { name: en.plans.detail.aiAdjust }))
    await waitFor(() => expect(screen.getByText('Push A')).toBeInTheDocument())

    // Second adjustment keeping the exact same plan name replaces previewA with previewB.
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

    // Nothing to save until something is changed. A failed save keeps the sheet open.
    expect(screen.queryByRole('button', { name: en.plans.detail.save })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
    await user.type(screen.getAllByLabelText('kg')[0]!, '5')
    mocks.save.mockResolvedValueOnce(false)
    await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: en.plans.detail.save })).toBeEnabled())
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('reviewing an adjustment', () => {
  const text = en.plans.detail
  const review = en.planAdjust
  const days = (samplePlan.structure as { days: PlanDay[] }).days
  const adjusted = (
    change: (week: PlanDay[]) => void,
    extra: Partial<PlanPreviewPayload> = {}
  ): { success: true; data: PlanPreviewPayload } => {
    const week = structuredClone(days)
    change(week)
    return { success: true, data: { name: 'Upper / Lower', frequency_per_week: 2, days: week, ...extra } }
  }
  const swapRow = (week: PlanDay[]) => {
    week[0]!.exercises[1] = { name: 'Pull-up', sets: 3, reps_min: 5, reps_max: 8, weight: null }
    week[2]!.exercises[0]!.sets = 2
  }
  const open = () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = vi.fn()
    render(<PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} onConfirm={onConfirm} />)
    const adjust = async (instruction: string) => {
      await user.type(screen.getByPlaceholderText(text.aiPlaceholder), `${instruction}{Enter}`)
    }
    return { user, onConfirm, adjust }
  }
  const linesOn = (day: string) =>
    within(screen.getByRole('list', { name: review.changesOn(day) }))
      .getAllByRole('listitem')
      .map((li) => li.textContent)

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
    answer(
      adjusted((week) => {
        week[0]!.exercises[0]!.sets = 1
      })
    )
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
      mocks.previewWorkoutPlan.mockImplementationOnce(
        async ({ current }) => answer ?? { success: true, data: { ...current, id: 'same', frequency_per_week: 2 } }
      )
    const said = async () => {
      for (const word of words) await waitFor(() => expect(status).toHaveTextContent(word))
      expect(status).not.toHaveTextContent(text.previewGenerated)
    }
    next()
    await adjust('swap rows')
    await said()
    expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()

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
      data: {
        ...current,
        id: 'preview-2',
        days: current.days.map((d: PlanDay, i: number) => (i === 2 ? { ...d, name: 'Legs' } : d)),
      },
    }))
    await adjust('call Wednesday Legs')
    await waitFor(() => expect(mocks.previewWorkoutPlan).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(review.wasCalled)).toBeInTheDocument()
    expect(linesOn('Mon')).toEqual(['New Pull-up 3 × 5–8 · 10 kg', 'Removed Row'])

    await user.click(screen.getByRole('button', { name: text.applyPlan }))
    // With the plan the review began from, so that a change made since is not overwritten.
    expect(onConfirm.mock.calls[0]![1]).toEqual({ name: 'Upper / Lower', description: null, days })
    expect(onConfirm.mock.calls[0]![0].days[0].exercises[1].weight).toBe(10)
  })

  it.each<[string, (week: PlanDay[]) => void, Partial<PlanPreviewPayload>, number]>([
    [
      'reps',
      (week) => {
        week[0]!.exercises[0]!.reps_max = 20
      },
      {},
      1,
    ],
    ['the plan name', () => {}, { name: 'Lighter bench' }, 0],
  ])(
    'says that weights stay when a request for lighter weights only changes %s',
    async (_what, change, extra, count) => {
      mocks.previewWorkoutPlan.mockResolvedValue(adjusted(change, extra))
      await open().adjust('make bench lighter')
      expect(await screen.findByText(review.weightNote)).toBeInTheDocument()
      expect(screen.getByText(review.summary(count))).toBeInTheDocument()
    }
  )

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
    expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
  })

  it('A7: is back at the plan when a request puts everything back', async () => {
    mocks.previewWorkoutPlan.mockResolvedValueOnce(adjusted(swapRow)).mockResolvedValueOnce(adjusted(() => {}))
    const { adjust } = open()
    await adjust('swap rows')
    await screen.findByText(review.summary(2))
    await adjust('actually put the old one back')
    expect(await screen.findByText(review.wentBack)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
    expect(mocks.previewWorkoutPlan.mock.calls[1]![0]).toMatchObject({ earlier: ['swap rows'], before: days })
  })

  it.each([
    ['the last step', false, ['Changed Bench 3 × 8–12 · 60 kg → 1 × 8–12 · 60 kg']],
    ['everything', true, null],
  ])('"undo that" in a review takes back %s', async (_what, all, left) => {
    const fewer = (week: PlanDay[]) => {
      week[0]!.exercises[0]!.sets = 1
    }
    mocks.previewWorkoutPlan
      .mockResolvedValueOnce(adjusted(fewer))
      .mockResolvedValueOnce(
        adjusted((week) => {
          fewer(week)
          week[2]!.name = 'Legs'
        })
      )
      .mockResolvedValueOnce({ success: true, noPlan: { kind: 'undo', all } })
    const { adjust } = open()
    await adjust('one set of bench')
    await screen.findByText(review.summary(1))
    await adjust('call Wednesday Legs')
    await screen.findByText(review.summary(2))
    await adjust('undo that')
    expect(await screen.findByText(review.wentBack)).toBeInTheDocument()
    if (left) expect(linesOn('Mon')).toEqual(left)
    else expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
    expect(screen.queryByText('Legs')).not.toBeInTheDocument()
  })

  it('says what was not done and why, with or without a change', async () => {
    const notes: PlanNotes = {
      notDone: [{ what: '8 days', why: 'a week has 7' }],
      weights: ['Pull-up', 'Dip', 'Plank', 'Crunch', 'Lunge'].map((exercise) => ({ exercise, why: 'noWeight' })),
    }
    const weights = 'Pull-up, Dip, Plank and 2 more: no weight to count from yet. Tap the day to enter one.'
    mocks.previewWorkoutPlan
      .mockResolvedValueOnce({ ...adjusted(() => {}), notes })
      .mockResolvedValueOnce({ ...adjusted(swapRow), notes })
    const { user, adjust } = open()
    const status = screen.getByRole('status')
    await adjust('8 days a week')
    await waitFor(() => expect(status).toHaveTextContent(review.noChange))
    for (const line of ['8 days: a week has 7', weights]) expect(within(status).getByText(line)).toBeInTheDocument()
    expect(status).not.toHaveTextContent(review.noChangeDesc)

    await user.click(screen.getByRole('button', { name: text.aiAdjust }))
    await waitFor(() => expect(status).toHaveTextContent(text.previewGenerated))
    expect(within(status).getByText(weights)).toBeInTheDocument()
  })

  it('says what pounds became in a plan in kg, in one line each and not as "not done"', async () => {
    const rounded = [
      { said: '5 lb', as: 2.5 },
      { said: '5 lb', as: 2 },
      { said: '185 lb', as: 85 },
    ]
    mocks.previewWorkoutPlan.mockResolvedValue({ ...adjusted(swapRow), notes: { notDone: [], weights: [], rounded } })
    const { adjust } = open()
    await adjust('add 5 lb to everything')
    const status = screen.getByRole('status')
    expect(
      await within(status).findByText('5 lb became 2 to 2.5 kg, rounded to a weight you can load.')
    ).toBeInTheDocument()
    expect(within(status).getByText('185 lb became 85 kg, rounded to a weight you can load.')).toBeInTheDocument()
    expect(status).not.toHaveTextContent(review.notDone)
  })

  it('says that a change for next week stays, without calling it "not done"', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue({
      ...adjusted(swapRow),
      notes: { notDone: [], weights: [], stays: true },
    })
    const { adjust } = open()
    await adjust('travelling next week')
    const status = screen.getByRole('status')
    await waitFor(() => expect(status).toHaveTextContent(review.stays))
    expect(status).not.toHaveTextContent(review.notDone)
  })

  it('A19: sends a question on to the coach, and leaves the plan', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue({ success: true, noPlan: { kind: 'question' } })
    const user = userEvent.setup({ delay: null })
    const onOpenChange = vi.fn()
    let asked: string | null = null
    const Coach = () => {
      const { isOpen, consumePrompt } = useCoach()
      useEffect(() => {
        if (isOpen) asked = consumePrompt()
      }, [isOpen, consumePrompt])
      return null
    }
    render(
      <CoachProvider>
        <Coach />
        <PlanDetailSheet plan={samplePlan} onOpenChange={onOpenChange} onSave={mocks.save} />
      </CoachProvider>
    )
    await user.type(screen.getByLabelText(text.aiTitle), 'how much protein is in 2 eggs{Enter}')
    expect(await screen.findByText(review.noPlan.question.title)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: review.askCoach }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(asked).toBe('how much protein is in 2 eggs')
  })

  it.each<[string, NoPlan, string]>([
    ['A20: a log entry', { kind: 'log' }, review.noPlan.log.detail],
    ['an emergency', { kind: 'emergency', advice: 'Stop exercising now.' }, 'Stop exercising now.'],
  ])('says where %s belongs', async (_what, noPlan, words) => {
    mocks.previewWorkoutPlan.mockResolvedValue({ success: true, noPlan })
    await open().adjust('did 3 sets of bench')
    expect(await screen.findByText(words)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.applyPlan })).not.toBeInTheDocument()
  })

  it('offers Save only for changes made by hand, and keeps the typed request then', async () => {
    const { user } = open()
    await user.type(screen.getByLabelText(text.aiTitle), 'less on Monday')
    expect(screen.queryByRole('button', { name: text.save })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: text.editDayAria('Upper') }))
    await user.type(screen.getAllByLabelText('kg')[0]!, '5')
    expect(screen.getByRole('button', { name: text.save })).toBeEnabled()
    expect(screen.getByLabelText(text.aiTitle)).toHaveValue('less on Monday')
  })

  it('does not send a request that is too long', async () => {
    const { user } = open()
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
      <PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />
    </UnitsProvider>
  )
  await user.click(screen.getByRole('button', { name: en.plans.detail.editDayAria('Upper') }))
  const [bench, row] = screen.getAllByLabelText('lb')
  expect(bench).toHaveValue(130)
  await user.clear(row!)
  await user.type(row!, '100')
  await user.click(screen.getByRole('button', { name: en.plans.detail.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  const [benchSaved, rowSaved] = mocks.save.mock.calls[0]![1].days[0].exercises
  expect(benchSaved.weight).toBe(60)
  expect(rowSaved.weight).toBeCloseTo(45.359237, 9)
})

describe('after an answer', () => {
  const ask = async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <CoachProvider>
        <PlanDetailSheet plan={samplePlan} onOpenChange={vi.fn()} onSave={mocks.save} />
      </CoachProvider>
    )
    const field = document.querySelector<HTMLTextAreaElement>('#plan-ai-instruction')!
    await user.type(field, 'is this any good?{Enter}')
    return field
  }

  it('gives the keyboard focus back to the field', async () => {
    // As browsers do with a field that is turned off.
    mocks.previewWorkoutPlan.mockImplementation(async () => {
      ;(document.activeElement as HTMLElement).blur()
      return { success: true, noPlan: { kind: 'log' } }
    })
    const field = await ask()
    await screen.findByText(en.planAdjust.noPlan.log.title)
    await waitFor(() => expect(field).toHaveFocus())
  })

  it('shows the advice that came with a question', async () => {
    mocks.previewWorkoutPlan.mockResolvedValue({
      success: true,
      noPlan: { kind: 'question', advice: 'Call a crisis line now' },
    })
    await ask()
    expect(await screen.findByText('Call a crisis line now')).toBeInTheDocument()
    expect(screen.getByText(en.planAdjust.noPlan.question.title)).toBeInTheDocument()
  })
})
