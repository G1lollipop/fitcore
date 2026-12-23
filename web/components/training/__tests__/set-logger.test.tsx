/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { SetLogger } from '@/components/training/set-logger'
import { UnitsProvider } from '@/components/units/units-context'
import type { CompletedSet } from '@/lib/training/session-state'

const done = (n: number, weightKg: number | null = 60, reps: number | null = 8): CompletedSet[] =>
  Array.from({ length: n }, (_, i) => ({ setNumber: i + 1, weightKg, reps, loggedAt: new Date() }))

function setup(props: Partial<React.ComponentProps<typeof SetLogger>> = {}) {
  const onLogSet = vi.fn()
  const onRemoveSet = vi.fn()
  const onAdd = vi.fn()
  const view = render(
    <SetLogger
      formId="f"
      targetSets={3}
      targetWeight={60}
      targetRepsMin={8}
      targetRepsMax={12}
      completedSets={[]}
      adding={false}
      onAdd={onAdd}
      onLogSet={onLogSet}
      onRemoveSet={onRemoveSet}
      {...props}
    />
  )
  const submit = () => fireEvent.submit(view.container.querySelector('form')!)
  return { ...view, onLogSet, onRemoveSet, onAdd, submit }
}

const weight = () => screen.getByPlaceholderText('kg') as HTMLInputElement
const reps = () => screen.getByPlaceholderText('reps') as HTMLInputElement

describe('SetLogger', () => {
  it('shows only the next set, filled with the plan targets', () => {
    setup()
    expect(screen.getByText('Set 1 of 3, aim for 8–12')).toBeInTheDocument()
    expect(weight()).toHaveValue(60)
    expect(reps()).toHaveValue(8)
  })

  it('says "1 rep" for a single', () => {
    setup({ completedSets: done(1, 100, 1) })
    expect(screen.getByText(/100kg × 1 rep$/)).toBeInTheDocument()
  })

  it('lists finished sets and starts the next one from what was just lifted', () => {
    const { onLogSet, submit } = setup({ completedSets: done(1, 62.5, 10) })
    expect(screen.getByText(/62\.5kg × 10 reps/)).toBeInTheDocument()
    expect(screen.getByText(/Set 2 of 3/)).toBeInTheDocument()
    submit()
    expect(onLogSet).toHaveBeenCalledWith(2, 62.5, 10)
  })

  it('steps weight by 2.5 kg and reps by 1, never below zero', () => {
    const { onLogSet, submit } = setup({ targetWeight: 20, targetRepsMin: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Set 1 weight in kg: 2.5 more' }))
    expect(weight()).toHaveValue(22.5)
    const fewer = screen.getByRole('button', { name: 'Set 1 reps: 1 less' })
    fireEvent.click(fewer)
    fireEvent.click(fewer)
    expect(reps()).toHaveValue(0)
    submit()
    expect(onLogSet).toHaveBeenCalledWith(1, 22.5, 0)
  })

  it('accepts typed decimals, and a set without a weight', () => {
    const { onLogSet, submit } = setup()
    expect(weight()).toHaveAttribute('step', 'any')
    fireEvent.change(weight(), { target: { value: '22.5' } })
    submit()
    expect(onLogSet).toHaveBeenLastCalledWith(1, 22.5, 8)
    fireEvent.change(weight(), { target: { value: '' } })
    submit()
    expect(onLogSet).toHaveBeenLastCalledWith(1, null, 8)
  })

  it('does not log a set with neither weight nor reps', () => {
    const { onLogSet, submit } = setup({ targetWeight: null, targetRepsMin: null })
    submit()
    expect(onLogSet).not.toHaveBeenCalled()
  })

  it('offers an extra set once the planned ones are done', () => {
    const { onAdd, container, unmount } = setup({ completedSets: done(3) })
    expect(container.querySelector('form')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a set' }))
    expect(onAdd).toHaveBeenCalledTimes(1)
    unmount()

    setup({ completedSets: done(3), adding: true })
    expect(screen.getByText(/Set 4, extra/)).toBeInTheDocument()
  })

  it('removes a finished set', () => {
    const { onRemoveSet } = setup({ completedSets: done(2) })
    fireEvent.click(screen.getByRole('button', { name: 'Remove set 2' }))
    expect(onRemoveSet).toHaveBeenCalledWith(2)
  })
})

describe('SetLogger in pounds', () => {
  const inLb = (props: Partial<React.ComponentProps<typeof SetLogger>> = {}) => {
    const onLogSet = vi.fn()
    const view = render(
      <UnitsProvider choice={{ body: 'metric', gym: 'lb' }}>
        <SetLogger
          formId="f"
          targetSets={3}
          targetWeight={60}
          targetRepsMin={8}
          completedSets={[]}
          adding={false}
          onAdd={vi.fn()}
          onLogSet={onLogSet}
          onRemoveSet={vi.fn()}
          {...props}
        />
      </UnitsProvider>
    )
    const field = () => screen.getByPlaceholderText('lb') as HTMLInputElement
    return { onLogSet, field, submit: () => fireEvent.submit(view.container.querySelector('form')!) }
  }

  it('starts from a planned weight that can be loaded, and logs what it shows', () => {
    const { onLogSet, field, submit } = inLb()
    expect(field()).toHaveValue(130)
    submit()
    expect(onLogSet).toHaveBeenCalledWith(1, 58.97, 8)
  })

  it('steps by 5 lb, and stepping back is the same kilos as before', () => {
    const { onLogSet, field, submit } = inLb({ completedSets: done(1, 60) })
    expect(screen.getByText(/132\.5lb × 8 reps/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set 2 weight in lb: 5 more' }))
    expect(field()).toHaveValue(137.5)
    fireEvent.click(screen.getByRole('button', { name: 'Set 2 weight in lb: 5 less' }))
    submit()
    expect(onLogSet).toHaveBeenCalledWith(2, 60, 8)
  })

  it('names the plan only when last time was another weight', () => {
    inLb({ lastTime: { weightKg: 60, reps: 8 } })
    expect(screen.getByText('Set 1 of 3, aim for 8')).toBeInTheDocument()
    cleanup()
    const { field } = inLb({ lastTime: { weightKg: 70, reps: 8 } })
    expect(field()).toHaveValue(154.5)
    expect(screen.getByText('Set 1 of 3, aim for 8 at 130lb')).toBeInTheDocument()
  })

  it('stores a typed 135 lb in kilos and lists it as 135 lb', () => {
    const { onLogSet, field, submit } = inLb()
    fireEvent.change(field(), { target: { value: '135' } })
    submit()
    const kg = onLogSet.mock.calls[0]![1] as number
    expect(kg).toBe(61.23)
    cleanup()
    inLb({ completedSets: done(1, kg) })
    expect(screen.getByText(/^135lb × 8 reps/)).toBeInTheDocument()
  })
})
