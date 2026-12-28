'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

/** Whether the window has room for the coach beside the page (`beside-coach` in globals.css). */
export const coachFitsBeside = () => window.matchMedia?.('(min-width: 73rem)').matches ?? true

interface CoachContextValue {
  isOpen: boolean
  open: (prompt?: string) => void
  close: () => void
  /** Goes up with each prompt that waits, so that an open coach notices it too. */
  prompts: number
  consumePrompt: () => string | null
}

const CoachContext = createContext<CoachContextValue | null>(null)

export function CoachProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const [prompts, setPrompts] = useState(0)
  const pendingPrompt = useRef<string | null>(null)

  const open = useCallback((prompt?: string) => {
    if (prompt?.trim()) {
      pendingPrompt.current = prompt.trim()
      setPrompts((n) => n + 1)
    }
    setIsOpen(true)
  }, [])

  const close = useCallback(() => setIsOpen(false), [])

  const consumePrompt = useCallback(() => {
    const p = pendingPrompt.current
    pendingPrompt.current = null
    return p
  }, [])

  const value = useMemo(
    () => ({
      isOpen,
      open,
      close,
      prompts,
      consumePrompt,
    }),
    [isOpen, open, close, prompts, consumePrompt]
  )

  return <CoachContext.Provider value={value}>{children}</CoachContext.Provider>
}

export function useCoach(): CoachContextValue {
  const ctx = useContext(CoachContext)
  if (!ctx) throw new Error('useCoach must be used inside <CoachProvider>')
  return ctx
}
