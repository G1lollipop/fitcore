import 'server-only'

import { supabase } from '@/lib/supabaseClient'

/** The user's weight, or `null` when it is not set or cannot be read: a workout is saved either way. */
export async function readWeightKg(userId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('user_settings')
      .select('weight')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) console.warn('[readWeightKg] could not read the weight:', error.message)
    return data?.weight ?? null
  } catch (error) {
    console.warn('[readWeightKg] could not read the weight:', String(error))
    return null
  }
}
