'use client'

import { useCallback, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { updateUnits } from '@/app/actions/settings'
import type { DashboardData } from '@/app/actions/types'
import type { Database } from '@/lib/database.types'
import { unitsFromPreferences, type UnitChange } from '@/lib/metrics/daily-targets'
import { gymUnitOf, type UnitChoice } from '@/lib/units'
import { settle } from '@/lib/utils/settle'
import { DASHBOARD_KEY } from './dashboard-key'
import { USER_SETTINGS_KEY } from './settings'

type SettingsRow = Database['public']['Tables']['user_settings']['Row'] | null

const after = (units: UnitChoice, { bodyUnits, gymUnit }: UnitChange): UnitChoice => ({
  body: bodyUnits ?? units.body,
  gym: gymUnit ?? units.gym,
})

/**
 * Switch units. Every tap shows on every page at once; only the saves wait for
 * each other, so the last tap also is the last one stored. Answers whether this
 * switch was stored.
 */
export function useSwitchUnits() {
  const qc = useQueryClient()
  const saves = useRef<{
    last: Promise<unknown>
    waiting: number
    failed: boolean
    /** What was tapped, and what is stored so far. Only used while saves wait. */
    wanted: UnitChoice | null
    stored: UnitChoice | null
  }>({ last: Promise.resolve(), waiting: 0, failed: false, wanted: null, stored: null })

  return useCallback(
    async (change: UnitChange): Promise<{ success: boolean; error?: string }> => {
      const state = saves.current
      const show = (units: UnitChoice) => {
        const { body: bodyUnits, gym } = units
        // Into what is there by then: another save may have changed the rest.
        qc.setQueryData<SettingsRow>(
          USER_SETTINGS_KEY,
          (row) =>
            row && {
              ...row,
              preferences: {
                ...(row.preferences as object | null),
                bodyUnits,
                gymUnit: gym ?? undefined,
              },
            }
        )
        qc.setQueryData<DashboardData | null>(DASHBOARD_KEY, (now) => now && { ...now, units })
      }

      const before =
        state.waiting > 0
          ? state.wanted!
          : unitsFromPreferences(qc.getQueryData<SettingsRow>(USER_SETTINGS_KEY)?.preferences)
      const wanted = after(before, change)
      // The unit already shown: the gym goes on following the body.
      if (wanted.body === before.body && gymUnitOf(wanted) === gymUnitOf(before)) {
        return { success: true }
      }
      if (state.waiting === 0) state.stored = before
      state.wanted = wanted
      state.waiting += 1
      show(wanted)

      const save = state.last.then(async () => {
        const result = await settle(updateUnits(change))
        state.waiting -= 1
        if (result.success) state.stored = after(state.stored!, change)
        else state.failed = true
        // Again: a read from before the switch may have arrived meanwhile.
        const done = state.waiting === 0
        show(done && state.failed ? state.stored! : state.wanted!)
        if (done && state.failed) {
          state.failed = false
          // It may have been stored all the same.
          void qc.invalidateQueries({ queryKey: USER_SETTINGS_KEY })
          void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
        }
        return result
      })
      state.last = save
      return save
    },
    [qc]
  )
}
