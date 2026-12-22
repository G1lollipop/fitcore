'use client'

import { useQuery } from '@tanstack/react-query'
import { getExerciseHistory, getWorkoutSets } from '@/app/actions/training-history'

/** A failed read is an error here, so it is tried again and never looks like "never done". */
function read<T>(data: T | null): T {
  if (data === null) throw new Error('Could not read the training history')
  return data
}

/**
 * Earlier workouts for the exercises of the running session. Read once, when the
 * training screen opens: nothing it holds changes while the session runs.
 */
export function useExerciseHistory(userId: string, sessionId: string, names: string[]) {
  return useQuery({
    queryKey: ['training-history', userId, sessionId],
    queryFn: async () => read(await getExerciseHistory(names, sessionId)),
    enabled: names.length > 0,
    staleTime: Infinity,
  })
}

/** The sets of one workout, read when it is opened (`null`: none is open). */
export function useWorkoutSets(workoutLogId: string | null) {
  return useQuery({
    queryKey: ['workout-sets', workoutLogId],
    queryFn: async () => read(await getWorkoutSets(workoutLogId!)),
    enabled: workoutLogId !== null,
    staleTime: 5 * 60 * 1000,
  })
}
