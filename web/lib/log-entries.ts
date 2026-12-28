import 'server-only'

import { supabase } from '@/lib/supabaseClient'
import type { Database } from '@/lib/database.types'
import { ActionError } from '@/lib/errors'
import { recomputeDailyStats } from '@/lib/stats/recompute-daily-stats'
import { isDateStr } from '@/lib/utils/date'
import { resolveLogWhen, type LogMove } from '@/lib/utils/log-when'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

/**
 * What food and workout entries have in common: storing one, changing or moving it,
 * deleting it and putting it back. The caller has checked who is asking and what was sent.
 * Every write is held to that user, and the totals of each day it touched are added up again.
 */
interface Entries {
  food_logs: DietLogItem
  workout_logs: WorkoutLogItem
}
type Table = keyof Entries
type Tables = Database['public']['Tables']
/** The columns of a new row, whose user is filled in here, and those an edit may set. */
type NewEntry<T extends Table> = Omit<Tables[T]['Insert'], 'user_id'> & { date: string }
type Values<T extends Table> = Omit<Tables[T]['Update'], 'id' | 'user_id' | 'date' | 'logged_at'>

const COLUMNS = {
  food_logs: 'id, date, food_name, calories, protein, carbs, fat, logged_at, meal',
  workout_logs: 'id, date, workout_name, sets, duration_minutes, calories_burned, logged_at',
} as const

type Failure = { success: false; error: string }
type Stored<T extends Table> = { success: true; data: Entries[T]; date: string }

/** The types of the two tables differ only in columns that this file never names. */
const from = (table: Table) => supabase.from(table as 'food_logs')

const failed = (table: Table, what: string, message: string, error: string): Failure => {
  console.error(`[${table}] ${what} failed:`, message)
  return { success: false, error }
}

const readEntry = async <T extends Table>(table: T, userId: string, id: string) => {
  const { data } = await from(table)
    .select(COLUMNS[table])
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  return data as unknown as (Entries[T] & { date: string }) | null
}

/**
 * Store a new entry, or one that was deleted. When its id is there already, an earlier try
 * was stored and its answer lost: that entry is confirmed if it is the user's own and
 * `isSame` finds it to be this one.
 */
export async function insertEntry<T extends Table>(
  table: T,
  userId: string,
  entry: NewEntry<T>,
  isSame: (stored: Entries[T]) => boolean = () => true
): Promise<Stored<T> | Failure> {
  const { date, ...data } = entry
  const { error } = await from(table).insert({ ...entry, user_id: userId } as never)
  if (!error) {
    await recomputeDailyStats(userId, date)
    return { success: true, data: data as unknown as Entries[T], date }
  }
  const stored = error.code === '23505' ? await readEntry(table, userId, entry.id ?? '') : null
  if (!stored || !isSame(stored)) {
    return failed(table, 'insert', error.message, ActionError.DB_INSERT_FAILED)
  }
  const { date: day, ...rest } = stored
  await recomputeDailyStats(userId, day)
  return { success: true, data: rest as unknown as Entries[T], date: day }
}

/** Replace an entry's values. With `move` it also gets that day and time; without it both stay. */
export async function updateEntry<T extends Table>(
  table: T,
  userId: string,
  id: string,
  values: Values<T>,
  move?: LogMove
): Promise<{ success: true } | Failure> {
  if (!id) return { success: false, error: ActionError.MISSING_ORIGINAL_ID }

  // A move changes two days. The stored one is read first, because the update
  // only answers with the new one.
  const moved = move && resolveLogWhen(move)
  if (moved && !moved.ok) return { success: false, error: moved.error }
  let storedDate: string | undefined
  if (moved) {
    const { data: stored, error } = await from(table)
      .select('date')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) return failed(table, 'read', error.message, ActionError.DB_UPDATE_FAILED)
    if (!stored) return { success: false, error: ActionError.ORIGINAL_RECORD_GONE }
    storedDate = stored.date
  }

  const { data: updated, error } = await from(table)
    .update({ ...values, ...(moved && { date: moved.date, logged_at: moved.loggedAt }) } as never)
    .eq('id', id)
    .eq('user_id', userId)
    .select('id, date')
  if (error) return failed(table, 'update', error.message, ActionError.DB_UPDATE_FAILED)
  if (!updated?.length) return { success: false, error: ActionError.ORIGINAL_RECORD_GONE }

  // `move.from` too: an earlier try may have moved the entry and then been cut off
  // before that day was added up again.
  const days = new Set([updated[0].date, storedDate, isDateStr(move?.from) ? move.from : undefined])
  for (const day of days) if (day) await recomputeDailyStats(userId, day)
  return { success: true }
}

/** Delete an entry. `data` and `date` are the entry and its day as stored, for an Undo. */
export async function deleteEntry<T extends Table>(
  table: T,
  userId: string,
  id: string
): Promise<Stored<T> | Failure> {
  const { data: deleted, error } = await from(table)
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select(COLUMNS[table])
  if (error) return failed(table, 'delete', error.message, ActionError.DB_DELETE_FAILED)
  const [entry] = (deleted ?? []) as unknown as (Entries[T] & { date: string })[]
  if (!entry) return { success: false, error: ActionError.RECORD_NOT_FOUND }
  const { date, ...data } = entry
  await recomputeDailyStats(userId, date)
  return { success: true, data: data as unknown as Entries[T], date }
}

/** Whether a stored entry holds these values, and the chosen time if there is one. */
export const holds =
  <V extends object>(values: V, loggedAt?: string) =>
  (stored: { logged_at: string }): boolean =>
    Object.entries(values).every(([key, value]) => stored[key as keyof typeof stored] === value) &&
    // Another time was chosen since: the form then updates the stored entry.
    (!loggedAt || Date.parse(stored.logged_at) === Date.parse(loggedAt))
