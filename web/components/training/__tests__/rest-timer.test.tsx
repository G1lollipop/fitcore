/// <reference types="@testing-library/jest-dom" />
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RestTimer } from '@/components/training/rest-timer'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const tick = (seconds: number) => act(() => void vi.advanceTimersByTime(seconds * 1000))

describe('RestTimer', () => {
  it('counts down, moves by 15 seconds, and completes once', () => {
    const onComplete = vi.fn()
    render(<RestTimer duration={60} onSkip={vi.fn()} onComplete={onComplete} />)
    tick(5)
    expect(screen.getByText('0:55')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '15 seconds more' }))
    expect(screen.getByText('1:10')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '15 seconds less' }))
    tick(54)
    expect(screen.getByText('0:01')).toBeInTheDocument()
    expect(onComplete).not.toHaveBeenCalled()
    tick(3)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('ends when less time is left than is taken off, and can be skipped', () => {
    const onComplete = vi.fn()
    const onSkip = vi.fn()
    render(<RestTimer duration={10} onSkip={onSkip} onComplete={onComplete} />)
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(onSkip).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '15 seconds less' }))
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
})
