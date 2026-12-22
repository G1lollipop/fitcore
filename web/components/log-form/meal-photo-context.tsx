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

/** The text that was in the log bar when the camera was tapped. */
export interface NoteSource {
  note: string
  /** The photo sent with this note is saved, so the text has done its job. */
  onUsed: () => void
  /** Give the text back. False when the log bar holds something else by now. */
  putBack: (focus?: boolean) => boolean
}

type Opener = (note?: NoteSource) => void

interface MealPhotoContextValue {
  /** Trigger the meal-photo file picker (opened by the registered widget). */
  openPicker: Opener
  /** The MealPhotoUpload widget registers its picker opener here on mount. */
  registerOpener: (fn: Opener | null) => void
  /** Notes of photos that are being read or reviewed right now. */
  notesInUse: ReadonlySet<string>
  /** Mark a photo's note as in use, or (`null`) as free again. */
  setNoteInUse: (photo: object, note: string | null) => void
}

const MealPhotoContext = createContext<MealPhotoContextValue | null>(null)

/**
 * Decouples the meal-photo file picker from the button that opens it (the
 * camera button in the home Quick Log bar). The `MealPhotoUpload` widget still
 * owns the picker + parsing pipeline; it just registers an opener here.
 */
export function MealPhotoProvider({ children }: { children: ReactNode }) {
  const opener = useRef<Opener | null>(null)
  const [notes, setNotes] = useState<ReadonlyMap<object, string>>(new Map())

  const registerOpener = useCallback((fn: Opener | null) => {
    opener.current = fn
  }, [])

  const openPicker = useCallback<Opener>((note) => {
    opener.current?.(note)
  }, [])

  const setNoteInUse = useCallback((photo: object, note: string | null) => {
    setNotes((prev) => {
      const next = new Map(prev)
      if (note) next.set(photo, note)
      else next.delete(photo)
      return next
    })
  }, [])

  const value = useMemo(
    () => ({ openPicker, registerOpener, setNoteInUse, notesInUse: new Set(notes.values()) }),
    [openPicker, registerOpener, setNoteInUse, notes]
  )

  return <MealPhotoContext.Provider value={value}>{children}</MealPhotoContext.Provider>
}

export function useMealPhoto(): MealPhotoContextValue {
  const ctx = useContext(MealPhotoContext)
  if (!ctx) throw new Error('useMealPhoto must be used inside <MealPhotoProvider>')
  return ctx
}
