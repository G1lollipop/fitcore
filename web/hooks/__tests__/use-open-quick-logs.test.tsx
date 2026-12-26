import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sendQuickLog } from '@/lib/utils/quick-log-submit'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard-key'
import { addDays, getTodayDate, zonedWallTime } from '@/lib/utils/date'
import { openQuickLogs } from '@/lib/utils/open-quick-logs'
import { useOpenQuickLogs } from '../use-open-quick-logs'

/** A page that was reloaded while a sentence was being read. */
const { quickLog, server } = vi.hoisted(() => ({
  quickLog: vi.fn(),
  server: { foods: [] as { id: string }[], reads: 0, weekReads: 0 },
}))
vi.mock('@/app/actions/quickLog', () => ({ quickLog }))
vi.mock('@/lib/analytics/logging-events', () => ({
  trackLoggingEvent: vi.fn(),
  elapsedLoggingMs: () => 0,
}))

const today = getTodayDate()
const week = [addDays(today, -6), today]
const read = async () => ({
  date: today,
  today: { diet_logs: [...server.foods], workout_logs: [] },
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  sessionStorage.clear()
  Object.assign(server, { foods: [], reads: 0, weekReads: 0 })
})
afterEach(() => {
  vi.useRealTimers()
})

const send = (when?: { date: string; time: string }) =>
  sendQuickLog({
    userId: 'u1',
    text: 'pizza',
    requestId: 'r1',
    entryPoint: 'home_log_bar',
    startedAt: 0,
    when,
  })

async function reload(userId = 'u1') {
  const qc = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  const initialData = await read()
  const { result, unmount } = renderHook(
    () => {
      useOpenQuickLogs(userId)
      useQuery({
        queryKey: ['nutrition', 'range', ...week],
        queryFn: async () => (
          (server.weekReads += 1),
          Object.fromEntries(week.map((d) => [d, {}]))
        ),
        initialData: Object.fromEntries(week.map((d) => [d, {}])),
        staleTime: Infinity,
      })
      return useQuery({
        queryKey: DASHBOARD_KEY,
        queryFn: () => ((server.reads += 1), read()),
        initialData,
        staleTime: Infinity,
      }).data.today.diet_logs
    },
    { wrapper }
  )
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  return { foods: result, pass, unmount }
}

it('shows the entry once the server has stored it, also when another food came first', async () => {
  quickLog.mockReturnValue(new Promise(() => {}))
  void send()
  const { foods, pass } = await reload()
  await pass(4_000)
  expect(foods.current).toEqual([])
  server.foods = [{ id: 'other' }]
  await pass(3_000)
  expect(foods.current).toEqual([{ id: 'other' }])
  server.foods = [{ id: 'other' }, { id: 'f1' }]
  await pass(6_000)
  expect(foods.current).toEqual([{ id: 'other' }, { id: 'f1' }])
  await pass(120_000)
  expect(server.reads).toBe(4)
  expect(openQuickLogs('u1')).toEqual([])
})

it('reads the day before once, at the end, when midnight has passed since', async () => {
  vi.setSystemTime(zonedWallTime(today, 23, 59).getTime() + 58_000)
  quickLog.mockReturnValue(new Promise(() => {}))
  void send()
  const { pass } = await reload()
  await pass(13_000)
  expect(server.weekReads).toBe(0)
  await pass(120_000)
  expect(server.weekReads).toBe(1)
  expect(server.reads).toBe(0)
})

it('stops when nothing comes', async () => {
  quickLog.mockReturnValue(new Promise(() => {}))
  void send()
  const { pass } = await reload()
  await pass(600_000)
  expect(server.reads).toBe(4)
})

it('reads nothing again after an answer, much later, or for another user', async () => {
  quickLog.mockResolvedValueOnce({ success: true, nothingToLog: true, items: [] })
  await send()
  const answered = await reload()
  await answered.pass(60_000)
  answered.unmount()

  quickLog.mockReturnValue(new Promise(() => {}))
  void send()
  const other = await reload('u2')
  await other.pass(60_000)
  other.unmount()
  const late = await reload()
  await late.pass(60_000)
  expect(server.reads).toBe(0)
})

it('reads Record again for an earlier day', async () => {
  quickLog.mockReturnValue(new Promise(() => {}))
  void send({ date: week[0]!, time: '12:00' })
  const { pass } = await reload()
  await pass(7_000)
  expect(server.weekReads).toBe(2)
  expect(server.reads).toBe(0)
})
