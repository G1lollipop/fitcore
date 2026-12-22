'use client'

import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getUserSettings } from '@/app/actions/onboarding'

/**
 * Single cache key for the user's settings row (body profile + nutrition
 * targets). Both the Settings sheet and the Edit-targets dialog
 * read from this one entry, so opening the second is instant.
 */
export const USER_SETTINGS_KEY = ['user-settings'] as const

/** Body profile / targets don't change often, so keep the cache warm. */
const USER_SETTINGS_STALE_TIME = 5 * 60 * 1000

/**
 * The user's settings, read when the dialog showing them is `open` (server
 * actions run one at a time, so reading them with the page would hold up a log).
 *
 * `isLoading` is also true while a cached row is being refreshed: the dialogs
 * copy the row into a form once, so they must not copy one that is out of date.
 *
 * Not loading and `data` still `undefined`: the read failed, or is waiting for a
 * connection. `null` is a user without a settings row.
 */
export function useUserSettings(open: boolean) {
  const { data, isPending, isFetching, isPaused } = useQuery({
    queryKey: USER_SETTINGS_KEY,
    queryFn: getUserSettings,
    staleTime: USER_SETTINGS_STALE_TIME,
    enabled: open,
  })
  return { data, isLoading: isFetching || (isPending && !isPaused) }
}

/** Drop the cached settings so the next read refetches (e.g. after a save). */
export function useInvalidateUserSettings() {
  const qc = useQueryClient()
  return useCallback(() => {
    void qc.invalidateQueries({ queryKey: USER_SETTINGS_KEY })
  }, [qc])
}
