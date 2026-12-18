'use client'

import { useState, type Dispatch, type DragEvent, type SetStateAction } from 'react'
import { rowEdits, type DayRow, type ExerciseRow } from '@/lib/plans/editor-rows'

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

export function useDragReorder<K>() {
  const [overKey, setOverKey] = useState<K | null>(null)
  const itemProps = (key: K, index: number, onMove: (from: number, to: number) => void) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLDivElement>) => {
      e.dataTransfer.setData('text/plain', String(index))
      e.dataTransfer.effectAllowed = 'move'
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setOverKey(key)
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      const from = Number(e.dataTransfer.getData('text/plain'))
      onMove(from, index)
      setOverKey(null)
    },
    onDragEnd: () => setOverKey(null),
    onDragLeave: () => setOverKey(null),
  })
  return { overKey, resetDrag: () => setOverKey(null), itemProps }
}
