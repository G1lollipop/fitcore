import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const fetchMock = vi.fn()
let useWakeResearch: typeof import('../hooks/use-wake-research').useWakeResearch
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  ;({ useWakeResearch } = await import('../hooks/use-wake-research'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('wakes the service after the page has loaded, not with it', () => {
  renderHook(() => useWakeResearch(false))
  expect(fetchMock).not.toHaveBeenCalled()
  vi.advanceTimersByTime(5_000)
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/ai/wake-research', { method: 'POST' })
})

it('wakes it when the coach opens, but not again within five minutes', () => {
  const { rerender } = renderHook(({ open }) => useWakeResearch(open), { initialProps: { open: true } })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const reopen = () => {
    rerender({ open: false })
    rerender({ open: true })
  }
  vi.advanceTimersByTime(4 * 60_000)
  reopen()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(60_000)
  reopen()
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

it('ignores a failure', async () => {
  fetchMock.mockRejectedValue(new TypeError('offline'))
  renderHook(() => useWakeResearch(true))
  await vi.advanceTimersByTimeAsync(0)
})
