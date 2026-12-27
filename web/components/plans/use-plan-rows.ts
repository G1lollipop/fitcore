'use client'

import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type DragEvent,
  type SetStateAction,
} from 'react'
import {
  rowEdits,
  rowProblems,
  type DayRow,
  type ExerciseRow,
  type RowProblems,
} from '@/lib/plans/editor-rows'
import type { PlanDay } from '@/lib/plans/types'

export function usePlanRows(initial: () => DayRow[]): {
  days: DayRow[]
  setDays: Dispatch<SetStateAction<DayRow[]>>
  patchDay: (idx: number, patch: Partial<DayRow>) => void
  toggleRest: (idx: number) => void
  patchExercise: (dayIdx: number, exIdx: number, patch: Partial<ExerciseRow>) => void
  addExercise: (dayIdx: number) => void
  removeExercise: (dayIdx: number, exIdx: number) => void
  moveExercise: (dayIdx: number, from: number, to: number) => void
} {
  const [days, setDays] = useState<DayRow[]>(initial)
  return {
    days,
    setDays,
    patchDay: (idx, patch) => setDays((prev) => rowEdits.patchDay(prev, idx, patch)),
    toggleRest: (idx) => setDays((prev) => rowEdits.toggleRest(prev, idx)),
    patchExercise: (dayIdx, exIdx, patch) =>
      setDays((prev) => rowEdits.patchExercise(prev, dayIdx, exIdx, patch)),
    addExercise: (dayIdx) => setDays((prev) => rowEdits.addExercise(prev, dayIdx)),
    removeExercise: (dayIdx, exIdx) =>
      setDays((prev) => rowEdits.removeExercise(prev, dayIdx, exIdx)),
    moveExercise: (dayIdx, from, to) =>
      setDays((prev) => rowEdits.moveExercise(prev, dayIdx, from, to)),
  }
}

/**
 * What stops the rows from being saved. It is shown from the first try on, and then follows
 * what is typed. `listRef` goes on the list of days.
 */
export function useRowCheck(days: DayRow[], stored?: PlanDay[]) {
  const [tries, setTries] = useState(0)
  const problems: RowProblems = tries > 0 ? rowProblems(days, stored) : {}
  const listRef = useRef<HTMLOListElement>(null)
  // Shown, not focused: a phone would open its keyboard over the message.
  useEffect(() => {
    if (tries > 0) {
      listRef.current
        ?.querySelector('[data-row-problem]')
        ?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    }
  }, [tries])
  return {
    problems,
    listRef,
    /** The first day that cannot be saved, or `null` when all can. */
    check: (): number | null => {
      const [first] = Object.keys(rowProblems(days, stored))
      if (first === undefined) return null
      setTries((n) => n + 1)
      return Number(first.split(':')[0])
    },
    reset: () => setTries(0),
  }
}

export function useDragReorder<K>() {
  const [overKey, setOverKey] = useState<K | null>(null)
  // What is dragged. Another day's row, text or a file is not dropped here.
  const dragged = useRef<{ list: number; index: number } | null>(null)
  const itemProps = (key: K, list: number, index: number, onMove: (from: number, to: number) => void) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLDivElement>) => {
      dragged.current = { list, index }
      // Firefox starts no drag without data.
      e.dataTransfer.setData('text/plain', String(index))
      e.dataTransfer.effectAllowed = 'move'
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setOverKey(key)
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      if (dragged.current?.list === list) onMove(dragged.current.index, index)
      dragged.current = null
      setOverKey(null)
    },
    onDragEnd: () => {
      dragged.current = null
      setOverKey(null)
    },
    onDragLeave: () => setOverKey(null),
  })
  return { overKey, resetDrag: () => setOverKey(null), itemProps }
}
