'use client'

import { useCallback, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { updateUnits } from '@/app/actions/settings'
import type { DashboardData } from '@/app/actions/types'
import type { Database, Json } from '@/lib/database.types'
import {
  changePreferences,
  unitsFromPreferences,
  type UnitChange,
} from '@/lib/metrics/daily-targets'
import { settle } from '@/lib/utils/settle'
import { DASHBOARD_KEY } from './dashboard-key'
import { USER_SETTINGS_KEY } from './settings'

type SettingsRow = Database['public']['Tables']['user_settings']['Row'] | null

/** Switch units: at once on every page, then stored. Answers whether that worked. */
export function useSwitchUnits() {
  const qc = useQueryClient()
  const last = useRef<Promise<unknown>>(Promise.resolve())
  return useCallback(
    (change: UnitChange): Promise<{ success: boolean; error?: string }> => {
      const run = async () => {
        const stored = () => qc.getQueryData<SettingsRow>(USER_SETTINGS_KEY)?.preferences ?? null
        const show = (preferences: Json | null) => {
          qc.setQueryData<SettingsRow>(USER_SETTINGS_KEY, (now) => now && { ...now, preferences })
          qc.setQueryData<DashboardData | null>(
            DASHBOARD_KEY,
            (now) => now && { ...now, units: unitsFromPreferences(preferences) }
          )
        }
        // On top of what is there by then: another save may have changed the rest.
        const showChange = () => show(changePreferences(stored(), change) ?? stored())
        const before = stored()
        showChange()
        const result = await settle(updateUnits(change))
        if (result.success) {
          // Again: a read from before the switch may have arrived meanwhile.
          showChange()
        } else {
          show(before)
          // It may have been stored all the same.
          void qc.invalidateQueries({ queryKey: USER_SETTINGS_KEY })
          void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
        }
        return result
      }
      // One after the other, so that a failed switch has one state to go back to.
      const result = last.current.then(run)
      last.current = result
      return result
    },
    [qc]
  )
}
