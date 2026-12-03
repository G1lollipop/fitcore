/// <reference types="@testing-library/jest-dom" />
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NumberInput } from '@/components/ui/number-input'

function Harness({ initial = 400, allowEmpty = false, onValue = vi.fn() }) {
  const [value, setValue] = useState<number | ''>(initial)
  return (
    <NumberInput
      aria-label="kcal"
      value={value}
      allowEmpty={allowEmpty}
      onValueChange={(v) => {
        setValue(v)
        onValue(v)
      }}
    />
  )
}

describe('NumberInput', () => {
  it('can be cleared and retyped', async () => {
    const onValue = vi.fn()
    render(<Harness onValue={onValue} />)
    const input = screen.getByLabelText('kcal')
    await userEvent.clear(input)
    expect(input).toHaveValue(null)
    await userEvent.type(input, '95')
    expect(input).toHaveValue(95)
    expect(onValue).toHaveBeenLastCalledWith(95)
  })

  it('refuses the minus sign', async () => {
    render(<Harness />)
    const input = screen.getByLabelText('kcal')
    await userEvent.clear(input)
    await userEvent.type(input, '-95')
    expect(input).toHaveValue(95)
  })

  it('drops a pasted minus sign', async () => {
    render(<Harness />)
    const input = screen.getByLabelText('kcal')
    await userEvent.clear(input)
    await userEvent.click(input)
    await userEvent.paste('-95')
    await userEvent.tab()
    expect(input).toHaveValue(95)
  })

  it('shows 0 after leaving a cleared field, or stays blank with allowEmpty', async () => {
    const { unmount } = render(<Harness />)
    let input = screen.getByLabelText('kcal')
    await userEvent.clear(input)
    await userEvent.tab()
    expect(input).toHaveValue(0)
    unmount()

    const onValue = vi.fn()
    render(<Harness allowEmpty onValue={onValue} />)
    input = screen.getByLabelText('kcal')
    await userEvent.clear(input)
    await userEvent.tab()
    expect(input).toHaveValue(null)
    expect(onValue).toHaveBeenLastCalledWith('')
  })
})
