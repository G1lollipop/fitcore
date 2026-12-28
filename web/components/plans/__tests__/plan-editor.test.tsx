import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const mocks = vi.hoisted(() => ({
  createCustomPlan: vi.fn(),
  setCurrentPlan: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/app/actions/plans', () => ({
  createCustomPlan: mocks.createCustomPlan,
  setCurrentPlan: mocks.setCurrentPlan,
}))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: vi.fn() }),
}))

import { PlanEditor } from '../plan-editor'

function createDataTransfer() {
  const store = new Map<string, string>()
  return {
    data: store,
    effectAllowed: 'none',
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? '',
  }
}

beforeEach(() => {
  mocks.createCustomPlan.mockReset().mockResolvedValue({ success: true, data: { id: 'new-plan-1' } })
  mocks.setCurrentPlan.mockReset().mockResolvedValue({ success: true })
  mocks.toast.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('PlanEditor characterization', () => {
  it('starts with Mon/Wed/Fri training days and converts blank numbers to 3/8/12 without weight keys', async () => {
    const user = userEvent.setup({ delay: null })
    const onCreated = vi.fn()
    const onOpenChange = vi.fn()
    render(<PlanEditor open onOpenChange={onOpenChange} onCreated={onCreated} />)

    // Three default training days (Mon, Wed, Fri) have exercise name inputs.
    const exerciseInputs = screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)
    expect(exerciseInputs).toHaveLength(3)

    // Enter name only on Day 1 (leave Day 2 & Day 3 blank so they drop and become rest).
    await user.type(exerciseInputs[0]!, 'Bench Press')
    const setsInputs = screen.getAllByLabelText(en.plans.detail.setsShort)
    const { fewestReps, mostReps } = en.plans.detail
    await user.clear(setsInputs[0]!)
    await user.clear(screen.getByLabelText(fewestReps('Bench Press'))) // blank -> 8
    await user.clear(screen.getByLabelText(mostReps('Bench Press'))) // blank -> 12

    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))

    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1))
    const payload = mocks.createCustomPlan.mock.calls[0]![0]
    expect(payload.name).toBe(en.plans.list.workoutDefaultName)
    expect(payload.frequency_per_week).toBe(1)
    expect(payload.days[0]).toEqual({
      name: 'Day 1',
      rest_day: false,
      exercises: [{ name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 12 }],
    })
    expect('weight' in payload.days[0].exercises[0]).toBe(false)
    expect(payload.days[2]).toEqual({ name: 'Day 2', rest_day: true, exercises: [] })
    expect(payload.days[4]).toEqual({ name: 'Day 3', rest_day: true, exercises: [] })

    expect(mocks.setCurrentPlan).toHaveBeenCalledWith('new-plan-1')
    expect(mocks.toast).toHaveBeenCalledWith({
      title: en.plans.editor.created,
      description: en.plans.editor.createdDesc,
    })
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('says which numbers cannot be planned, and stores nothing until they are changed', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)
    const create = () => user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    await user.type(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!, 'Squat')
    const sets = screen.getAllByLabelText(en.plans.detail.setsShort)[0]!
    await user.clear(sets)
    await user.type(sets, '0')
    await create()
    expect(mocks.createCustomPlan).not.toHaveBeenCalled()
    expect(sets).toHaveAccessibleDescription(en.plans.detail.problem.sets(200))
    expect(sets).toBeInvalid()

    await user.type(sets, '{Backspace}4')
    expect(sets).toBeValid()
    await create()
    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1))
  })

  it('keeps the reps in order when only one end is typed', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)
    await user.type(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!, 'Calves')
    await user.clear(screen.getByLabelText(en.plans.detail.mostReps('Calves')))
    const fewest = screen.getByLabelText(en.plans.detail.fewestReps('Calves'))
    await user.clear(fewest)
    await user.type(fewest, '20')
    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1))
    expect(mocks.createCustomPlan.mock.calls[0]![0].days[0].exercises[0]).toMatchObject({
      reps_min: 20,
      reps_max: 20,
    })
  })

  it('leaves both days as they are when a row is dropped on another day', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)
    for (const day of [0, 1])
      await user.click(screen.getAllByRole('button', { name: en.plans.detail.addExercise })[day]!)
    const names = () =>
      screen.getAllByPlaceholderText<HTMLInputElement>(en.plans.detail.exercisePlaceholder).slice(0, 4)
    for (const [i, name] of ['Mon A', 'Mon B', 'Wed A', 'Wed B'].entries()) await user.type(names()[i]!, name)

    const rows = screen
      .getAllByRole('button', { name: en.plans.detail.dragToReorder })
      .map((handle) => handle.parentElement!)
    const dt = createDataTransfer()
    fireEvent.dragStart(rows[1]!, { dataTransfer: dt })
    fireEvent.drop(rows[2]!, { dataTransfer: dt })
    expect(names().map((input) => input.value)).toEqual(['Mon A', 'Mon B', 'Wed A', 'Wed B'])
  })

  it('toggles rest days, supports drag reordering, and preserves order on save', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)

    // Toggle Mon off (hides its exercises) then back on (shows them again).
    const restCheckboxes = screen.getAllByRole('checkbox')
    await user.click(restCheckboxes[0]!)
    expect(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)).toHaveLength(2)
    await user.click(restCheckboxes[0]!)
    expect(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)).toHaveLength(3)

    // Add second exercise to Mon and reorder first -> second via drag & drop.
    await user.click(screen.getAllByRole('button', { name: en.plans.detail.addExercise })[0]!)
    const exInputs = screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)
    await user.type(exInputs[0]!, 'First')
    await user.type(exInputs[1]!, 'Second')

    const handles = screen.getAllByRole('button', { name: en.plans.detail.dragToReorder })
    const row0 = handles[0]!.parentElement!
    const row1 = handles[1]!.parentElement!
    const dt = createDataTransfer()
    fireEvent.dragStart(row0, { dataTransfer: dt })
    fireEvent.dragOver(row1, { dataTransfer: dt })
    fireEvent.drop(row1, { dataTransfer: dt })

    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1))
    expect(mocks.createCustomPlan.mock.calls[0]![0].days[0].exercises.map((e: { name: string }) => e.name)).toEqual([
      'Second',
      'First',
    ])
  })

  it('shows needTraining toast with no server call when every day has no named exercises', async () => {
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    expect(mocks.createCustomPlan).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith({
      variant: 'destructive',
      title: en.plans.editor.needTraining,
    })
  })

  it('keeps the editor open and surfaces failure toast when createCustomPlan fails', async () => {
    mocks.createCustomPlan.mockResolvedValueOnce({ success: false, error: 'DB_INSERT_FAILED' })
    const user = userEvent.setup({ delay: null })
    const onOpenChange = vi.fn()
    const onCreated = vi.fn()
    render(<PlanEditor open onOpenChange={onOpenChange} onCreated={onCreated} />)

    await user.type(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!, 'Squat')
    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: en.plans.editor.createFailed,
        description: en.errors.DB_INSERT_FAILED,
      })
    )
    expect(onCreated).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.setCurrentPlan).not.toHaveBeenCalled()
  })

  it('unlocks and keeps the plan on screen when the save gets no answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.createCustomPlan.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
    const user = userEvent.setup({ delay: null })
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={vi.fn()} />)
    const first = screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!
    await user.type(first, 'Squat')
    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: en.plans.editor.createFailed,
        description: en.errors.NO_ANSWER,
      })
    )
    expect(screen.getByRole('button', { name: en.plans.editor.create })).toBeEnabled()
    expect(first).toHaveValue('Squat')

    // Trying again, also with another content, is for the same plan.
    await user.type(first, ' jump')
    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(2))
    const ids = mocks.createCustomPlan.mock.calls.map((call) => call[1])
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(ids[1]).toBe(ids[0])
  })

  it.each([
    ['gets no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['is refused', () => Promise.resolve({ success: false, error: 'boom' })],
  ])('does not store the plan again when only making it current %s', async (_how, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.setCurrentPlan.mockImplementationOnce(reply)
    const user = userEvent.setup({ delay: null })
    const onCreated = vi.fn()
    render(<PlanEditor open onOpenChange={vi.fn()} onCreated={onCreated} />)
    await user.type(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!, 'Squat')
    const create = () => user.click(screen.getByRole('button', { name: en.plans.editor.create }))

    await create()
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: en.resilience.planInactiveTitle }))
    )
    expect(onCreated).not.toHaveBeenCalled()

    await create()
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1)
    expect(mocks.setCurrentPlan.mock.calls).toEqual([['new-plan-1'], ['new-plan-1']])
  })

  it('blocks closing the sheet while a save is in flight', async () => {
    let resolveSave!: (v: unknown) => void
    mocks.createCustomPlan.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )
    const user = userEvent.setup({ delay: null })
    const onOpenChange = vi.fn()
    render(<PlanEditor open onOpenChange={onOpenChange} onCreated={vi.fn()} />)

    await user.type(screen.getAllByPlaceholderText(en.plans.detail.exercisePlaceholder)[0]!, 'Deadlift')
    await user.click(screen.getByRole('button', { name: en.plans.editor.create }))
    await waitFor(() => expect(mocks.createCustomPlan).toHaveBeenCalledTimes(1))

    await user.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()

    resolveSave({ success: true, data: { id: 'p-2' } })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})
