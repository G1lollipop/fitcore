'use client'

import { useCallback } from 'react'
import { skipToken, useQuery, useQueryClient, type SkipToken } from '@tanstack/react-query'
import { getExerciseHistory, getProgress, getWorkoutSets } from '@/app/actions/training-history'
import type { ExerciseHistory } from '@/lib/metrics/training-history'
import { isUnread } from './read-state'

/** A failed read is an error here, so it is tried again and never looks like "never done". */
function read<T>(data: T | null): T {
  if (data === null) throw new Error('Could not read the training history')
  return data
}

const historyKey = (userId: string, sessionId: string) =>
  ['training-history', userId, sessionId] as const

/**
 * Earlier workouts for the exercises of the running session. Read once, when the
 * training screen opens: nothing it holds changes while the session runs.
 */
export function useExerciseHistory(userId: string, sessionId: string, names: string[]) {
  const query = useQuery({
    queryKey: historyKey(userId, sessionId),
    queryFn: async () => read(await getExerciseHistory(names, sessionId)),
    enabled: names.length > 0,
    staleTime: Infinity,
  })
  return { ...query, isUnread: isUnread(query) }
}

/** The same for a workout that is minimized. It only watches that read and starts none. */
export function useLoadedExerciseHistory(userId: string, sessionId: string) {
  return useQuery({
    queryKey: historyKey(userId, sessionId),
    queryFn: skipToken as SkipToken | (() => Promise<ExerciseHistory[]>),
  }).data
}

/**
 * Last week and the strength lines. Read each time Trends opens: any save could
 * have changed them, and what was read before stays on screen meanwhile.
 */
export function useProgress(userId: string | undefined, today: string) {
  return useQuery({
    queryKey: ['progress', userId, today],
    queryFn: async () => read(await getProgress(today)),
    enabled: !!userId,
    staleTime: 0,
  })
}

const workoutSetsKey = (workoutLogId: string | null) => ['workout-sets', workoutLogId] as const

/** The sets of one workout, read when it is opened (`null`: none is open). */
export function useWorkoutSets(workoutLogId: string | null) {
  const query = useQuery({
    queryKey: workoutSetsKey(workoutLogId),
    queryFn: async () => read(await getWorkoutSets(workoutLogId!)),
    enabled: workoutLogId !== null,
    staleTime: 5 * 60 * 1000,
  })
  return { ...query, isUnread: isUnread(query) }
}

/** The sets of a finished workout were edited: "last time", "Best yet" and Trends count them too. */
export function useSetsChanged() {
  const qc = useQueryClient()
  return useCallback(
    (workoutLogId: string) => {
      qc.removeQueries({ queryKey: workoutSetsKey(workoutLogId) })
      void qc.invalidateQueries({ queryKey: ['training-history'] })
      void qc.invalidateQueries({ queryKey: ['progress'] })
    },
    [qc]
  )
}

/** Drop a workout's sets after sending new ones, so Record never shows the old ones. */
export function useForgetWorkoutSets() {
  const qc = useQueryClient()
  return useCallback(
    (workoutLogId: string) => qc.removeQueries({ queryKey: workoutSetsKey(workoutLogId) }),
    [qc]
  )
}
