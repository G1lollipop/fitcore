import { isAuthRetryableFetchError } from '@supabase/supabase-js'

/**
 * Supabase Auth gave no answer: no connection, a server error or too many requests.
 * That says nothing about the user, so never take it for "signed out".
 */
export const isAuthOutage = (error: { status?: number } | null | undefined): boolean =>
  !!error && (isAuthRetryableFetchError(error) || error.status === 429)
