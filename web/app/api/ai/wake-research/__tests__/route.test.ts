// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ user: vi.fn(), wake: vi.fn(), after: vi.fn() }))
vi.mock('next/server', () => ({ after: mocks.after }))
vi.mock('@/lib/auth/require-user', () => ({ getUserOrNull: mocks.user }))
vi.mock('@/lib/ai/rag-client', () => ({ wakeRagService: mocks.wake }))

let POST: typeof import('../route').POST
beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers()
  ;({ POST } = await import('../route'))
})

it('refuses a signed-out caller and leaves the service alone', async () => {
  mocks.user.mockResolvedValue(null)
  expect((await POST()).status).toBe(401)
  expect(mocks.after).not.toHaveBeenCalled()
})

it('answers before the service is woken', async () => {
  mocks.user.mockResolvedValue({ id: 'u', isGuest: true })
  expect((await POST()).status).toBe(204)
  expect(mocks.wake).not.toHaveBeenCalled()
  expect(mocks.after).toHaveBeenCalledExactlyOnceWith(mocks.wake)
})

it('passes on one request per five minutes, whoever asks', async () => {
  for (let i = 0; i < 50; i++) {
    mocks.user.mockResolvedValue({ id: `u${i}`, isGuest: true })
    expect((await POST()).status).toBe(204)
  }
  expect(mocks.after).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(5 * 60_000)
  await POST()
  expect(mocks.after).toHaveBeenCalledTimes(2)
})
