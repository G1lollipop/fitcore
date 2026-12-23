import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { DashboardData } from '@/app/actions/types'
import type { UnitChoice } from '@/lib/units'
import { getTodayDate } from '@/lib/utils/date'
import { DASHBOARD_KEY, useDashboardData } from '../dashboard'
import { USER_SETTINGS_KEY, useUserSettings } from '../settings'
import { useSwitchUnits } from '../units'

const mocks = vi.hoisted(() => ({ dashboard: vi.fn(), settings: vi.fn(), units: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: mocks.dashboard }))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: mocks.settings }))
vi.mock('@/app/actions/settings', () => ({ updateUnits: mocks.units }))

const LB: UnitChoice = { body: 'imperial', gym: null }
const page = (more: Partial<DashboardData> = {}): DashboardData => ({
  date: getTodayDate(),
  goals: { target_calories: 2000, target_protein: 150, target_carbs: 200, target_fat: 70 },
  units: { body: 'metric', gym: null },
  today: null,
  ...more,
})

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)
const shownUnits = () => client.getQueryData<DashboardData>(DASHBOARD_KEY)?.units

beforeEach(() => {
  vi.resetAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
})

it('keeps the units on the page when a later read of the settings fails', async () => {
  mocks.dashboard.mockResolvedValue(page({ goals: null, units: undefined, failed: ['goals', 'plan'] }))
  const { result } = renderHook(() => useDashboardData(page({ units: LB }), 'user-1'), { wrapper })
  await act(() => client.invalidateQueries({ queryKey: DASHBOARD_KEY }))
  await waitFor(() => expect(result.current.data?.failed).toEqual(['goals', 'plan']))
  expect(result.current.data?.units).toEqual(LB)
})

it('shows a switch on every page at once, before it is stored, and drops nothing else', async () => {
  let answer = (_: { success: boolean }) => {}
  mocks.units.mockReturnValue(new Promise((done) => (answer = done)))
  client.setQueryData(DASHBOARD_KEY, page())
  client.setQueryData(USER_SETTINGS_KEY, { weight: 80, preferences: { goal: 'lose' } })
  const { result } = renderHook(() => useSwitchUnits(), { wrapper })

  let saved: Promise<unknown>
  act(() => void (saved = result.current({ bodyUnits: 'imperial' })))
  expect(shownUnits()).toEqual(LB)
  expect(client.getQueryData(USER_SETTINGS_KEY)).toMatchObject({
    weight: 80,
    preferences: { goal: 'lose', bodyUnits: 'imperial' },
  })
  // A read from before the switch must not undo it.
  client.setQueryData(DASHBOARD_KEY, page())
  answer({ success: true })
  await act(async () => void (await saved))
  expect(shownUnits()).toEqual(LB)
})

it('takes over units switched on another device when the settings are read', async () => {
  mocks.settings.mockResolvedValue({ preferences: { bodyUnits: 'imperial', gymUnit: 'kg' } })
  client.setQueryData(DASHBOARD_KEY, page())
  renderHook(() => useUserSettings(true), { wrapper })
  await waitFor(() => expect(shownUnits()).toEqual({ body: 'imperial', gym: 'kg' }))
})
