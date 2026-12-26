'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'

/** The text that was in the log bar when the camera was tapped. */
export interface NoteSource {
  note: string
  /** The photo sent with this note is saved, so the text has done its job. */
  onUsed: () => void
  /** Give the text back. False when the log bar holds something else by now. */
  putBack: (focus?: boolean) => boolean
}

/** A photo that is being read, or that waits for the user. */
export interface PhotoInProgress {
  previewUrl: string
  note: string
  /** Set once it failed. */
  failed?: {
    title: string
    reason?: string
    retry?: () => void
    /** A guest has no AI actions left: signing up is the way on. */
    demoOver?: boolean
    dismiss: () => void
  }
  /** Set once it is read, but the user has to look at it before it is saved. */
  unsure?: { name: string; check: () => void }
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
  /** Photos on their way, oldest first: Today shows them as rows of the day's list. */
  inProgress: readonly PhotoInProgress[]
  /** Show a photo there, or (`null`) take it away. */
  setInProgress: (photo: object, state: PhotoInProgress | null) => void
  /** Meal pages that want to be on screen, in turn. See `useMealTurn`. */
  turns: readonly string[]
  setTurn: (id: string, wants: boolean) => void
  /** The field of the log bar on Today. */
  barRef: RefObject<HTMLTextAreaElement | null>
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

  const [photos, setPhotos] = useState<ReadonlyMap<object, PhotoInProgress>>(new Map())
  const setInProgress = useCallback((photo: object, state: PhotoInProgress | null) => {
    setPhotos((prev) => {
      const next = new Map(prev)
      if (state) next.set(photo, state)
      else next.delete(photo)
      return next
    })
  }, [])

  const [turns, setTurns] = useState<readonly string[]>([])
  const setTurn = useCallback((id: string, wants: boolean) => {
    setTurns((prev) =>
      prev.includes(id) === wants ? prev : wants ? [...prev, id] : prev.filter((x) => x !== id)
    )
  }, [])

  const barRef = useRef<HTMLTextAreaElement>(null)

  const value = useMemo(
    () => ({
      openPicker,
      registerOpener,
      setNoteInUse,
      notesInUse: new Set(notes.values()),
      inProgress: [...photos.values()],
      setInProgress,
      turns,
      setTurn,
      barRef,
    }),
    [openPicker, registerOpener, setNoteInUse, notes, photos, setInProgress, turns, setTurn]
  )

  return <MealPhotoContext.Provider value={value}>{children}</MealPhotoContext.Provider>
}

/**
 * Whether the meal page with this id may be on screen. A second answer can arrive while
 * the user looks at the first meal, and must not take its place under their finger.
 */
export function useMealTurn(id: string, wants: boolean): boolean {
  const { turns, setTurn } = useMealPhoto()
  useEffect(() => {
    setTurn(id, wants)
    return () => setTurn(id, false)
  }, [id, wants, setTurn])
  return wants && turns[0] === id
}

export function useMealPhoto(): MealPhotoContextValue {
  const ctx = useContext(MealPhotoContext)
  if (!ctx) throw new Error('useMealPhoto must be used inside <MealPhotoProvider>')
  return ctx
}
