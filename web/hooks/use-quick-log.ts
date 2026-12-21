'use client'

import { createContext, useContext } from 'react'
import type { QuickLogResult } from '@/app/actions/quickLog'

export interface QuickLogContextValue {
  open: boolean
  setOpen: (next: boolean) => void
  toggle: () => void
  /** Auth'd user id passed down from the page; undefined while signing in. */
  userId?: string
  /** Optional callback fired after a successful submission (e.g. to refresh dashboard data). */
  onLogged?: () => void
  /** Receives the typed line and the entries it became, so Today can show them for checking. */
  onSaved?: (text: string, items: QuickLogResult[]) => void
}

export const QuickLogContext = createContext<QuickLogContextValue | null>(null)

export function useQuickLog(): QuickLogContextValue {
  const ctx = useContext(QuickLogContext)
  if (!ctx) {
    throw new Error('useQuickLog must be used inside <QuickLogProvider>')
  }
  return ctx
}
