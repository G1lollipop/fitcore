'use server';

import { revalidatePath } from 'next/cache';
import { createHash, randomUUID } from 'crypto';
import { supabase } from '@/lib/supabaseClient';
import { fetchNutritionApi } from '@/lib/ai/nutrition-client';
import {
  addNutrition,
  isTransientAiFailure,
  splitQuickLog,
  toQuickLogItems,
  type ParsedSegment,
  type QuickLogResult,
} from '@/lib/ai/quick-log-parser';
import { Database, Json } from '@/lib/database.types';
import { getTodayDate } from '@/lib/utils/date';
import { authedUserId } from '@/lib/auth/require-user';
import { chargeGuestAiCredit, refundGuestAiCredit } from '@/lib/auth/guest-ai-credit';
import { ActionError } from '@/lib/errors';

export type {
  QuickLogFoodResult,
  QuickLogResult,
  QuickLogWorkoutResult,
} from '@/lib/ai/quick-log-parser';

type FoodLogInsert = Database['public']['Tables']['food_logs']['Insert'];
type WorkoutLogInsert = Database['public']['Tables']['workout_logs']['Insert'];

export type QuickLogResponse =
  | { success: true; items: QuickLogResult[]; nothingToLog?: undefined }
  /** The input logs nothing (a question, reminder, plan, skipped meal): no rows, no writes. */
  | { success: true; items: []; nothingToLog: true }
  | { success: false; error: string };

/**
 * Per-stage timings for one quickLog call, printed as one JSON line when
 * QUICK_LOG_TIMING=1 (used by the latency baseline; off in normal runs).
 * Epoch milliseconds, so a local run can line them up with browser timings.
 */
function startTiming() {
  const enabled = process.env.QUICK_LOG_TIMING === '1';
  const startedAt = Date.now();
  const marks: Record<string, number> = {};
  const extra: Record<string, unknown> = {};
  let flushed = false;
  return {
    mark(name: string) {
      if (enabled) marks[name] = Date.now() - startedAt;
    },
    set(name: string, value: unknown) {
      if (enabled) extra[name] = value;
    },
    flush(outcome: string) {
      if (!enabled) return;
      flushed = true;
      console.info(
        '[quickLog:timing] ' +
          JSON.stringify({ startedAt, endedAt: Date.now(), outcome, marks, ...extra })
      );
    },
    /** A Qwen call that settled after the response was decided (its answer is ignored). */
    lateQwen(ms: number, ok: boolean) {
      if (!enabled || !flushed) return;
      console.info(
        '[quickLog:late-qwen] ' + JSON.stringify({ requestId: extra.requestId, ms, ok, settledAt: Date.now() })
      );
    },
  };
}

async function getCommittedQuickLog(
  userId: string,
  requestId: string,
  requestHash: string
): Promise<QuickLogResponse | null> {
  const { data, error } = await supabase.rpc('get_quick_log_result', {
    p_user_id: userId,
    p_request_id: requestId,
    p_request_hash: requestHash,
  });

  if (error) {
    console.error('[quickLog] idempotency lookup error:', error.message);
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  if (data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.items)) {
    console.error('[quickLog] idempotency lookup returned an invalid result');
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  return { success: true, items: data.items as unknown as QuickLogResult[] };
}

/**
 * Single-shot quick-log entrypoint for the natural-language command bar.
 *
 * Flow: Gemini splits food/workouts → Qwen estimates food nutrition → an atomic RPC
 * inserts every item and refreshes today's aggregate. The request id makes a
 * repeated delivery return the original result instead of inserting again.
 * When Gemini says the input logs nothing, the action writes nothing (no rows,
 * no request record, totals untouched) and returns `nothingToLog: true`.
 */
export async function quickLog(
  userInput: string,
  requestId?: string
): Promise<QuickLogResponse> {
  const timing = startTiming();
  const a = await authedUserId();
  timing.mark('auth');
  if (!a.ok) return a.result;
  const userId = a.userId;
  const trimmed = userInput.trim();
  if (!trimmed) {
    return { success: false, error: ActionError.MISSING_PARAMS };
  }

  const resolvedRequestId = requestId ?? randomUUID();
  timing.set('requestId', resolvedRequestId);
  const requestHash = createHash('sha256').update(trimmed).digest('hex');
  const cached = await getCommittedQuickLog(userId, resolvedRequestId, requestHash);
  timing.mark('lookup');
  if (cached) {
    if (cached.success) revalidatePath('/');
    timing.flush(cached.success ? 'replayed' : 'lookup_failed');
    return cached;
  }
  // Guests pay for the AI parse from their demo allowance; a replay above is free.
  const refusal = await chargeGuestAiCredit(userId, a.isGuest);
  if (refusal) {
    timing.flush('guest_limit');
    return { success: false, error: refusal };
  }
  let segments: ParsedSegment[];
  let nothingToLog = false;
  try {
    const split = await splitQuickLog(trimmed);
    timing.mark('split');
    timing.set('model', split.model);
    nothingToLog = split.nothingToLog;
    // Qwen calls that settle before the response is logged appear here; any
    // that miss the budget and settle later are logged as late-qwen lines.
    const nutritionMs: number[] = [];
    timing.set('nutritionMs', nutritionMs);
    segments = await addNutrition(split.segments, {
      fetchNutrition: async (meal) => {
        const started = Date.now();
        let ok = false;
        try {
          const nutrition = await fetchNutritionApi(meal);
          ok = true;
          return nutrition;
        } finally {
          nutritionMs.push(Date.now() - started);
          timing.lateQwen(Date.now() - started, ok);
        }
      },
    });
    timing.mark('nutrition');
    timing.set(
      'nutritionSources',
      segments.filter((s) => s.kind === 'food').map((s) => s.nutrition_source)
    );
  } catch (parseError) {
    // A committed request may have lost its response. Recover its cached result
    // if a transient AI failure prevents parsing the retry.
    const cached = await getCommittedQuickLog(userId, resolvedRequestId, requestHash);
    if (cached) {
      if (cached.success) revalidatePath('/');
      timing.flush('replayed_after_parse_error');
      return cached;
    }
    // Return a code instead of throwing: a thrown error reaches the browser
    // as the provider's raw text in development ("503 status code (no body)")
    // and as Next's opaque masked message in production.
    console.error('[quickLog] parse failed:', parseError);
    const transient = isTransientAiFailure(parseError);
    if (transient) await refundGuestAiCredit(userId, a.isGuest);
    timing.flush(transient ? 'ai_unavailable' : 'parse_failed');
    return {
      success: false,
      error: transient ? ActionError.AI_UNAVAILABLE : ActionError.AI_PARSE_FAILED,
    };
  }

  if (segments.length === 0) {
    // A request with this id may have committed while this one was parsing.
    const cached = await getCommittedQuickLog(userId, resolvedRequestId, requestHash);
    if (cached) {
      if (cached.success) revalidatePath('/');
      timing.flush('replayed_after_empty_parse');
      return cached;
    }
    // Nothing to log is an answer, not a failure: nothing is written, and the
    // request id is not recorded (a retry simply asks again).
    if (nothingToLog) {
      timing.flush('nothing_to_log');
      return { success: true, nothingToLog: true, items: [] };
    }
    timing.flush('parse_empty');
    return { success: false, error: ActionError.AI_PARSE_EMPTY };
  }

  const today = getTodayDate();
  const { dietLogs, workoutLogs, results } = toQuickLogItems(segments, new Date().toISOString());

  const foodRows: FoodLogInsert[] = dietLogs.map((d) => ({
    id: d.id,
    user_id: userId,
    date: today,
    food_name: d.food_name,
    calories: d.calories,
    protein: d.protein,
    carbs: d.carbs,
    fat: d.fat,
    logged_at: d.logged_at,
  }));
  const workoutRows: WorkoutLogInsert[] = workoutLogs.map((w) => ({
    id: w.id,
    user_id: userId,
    date: today,
    workout_name: w.workout_name,
    sets: w.sets,
    duration_minutes: w.duration_minutes,
    calories_burned: w.calories_burned,
    logged_at: w.logged_at,
  }));

  const { data, error } = await supabase.rpc('commit_quick_log', {
    p_user_id: userId,
    p_request_id: resolvedRequestId,
    p_request_hash: requestHash,
    p_date: today,
    p_food_rows: foodRows as unknown as Json,
    p_workout_rows: workoutRows as unknown as Json,
    p_items: results as unknown as Json,
  });
  timing.mark('commit');

  if (error) {
    console.error('[quickLog] atomic save error:', error.message);
    timing.flush('commit_failed');
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.items)) {
    console.error('[quickLog] atomic save returned an invalid result');
    timing.flush('commit_invalid');
    return { success: false, error: ActionError.DB_INSERT_FAILED };
  }

  const committedItems = data.items as unknown as QuickLogResult[];

  revalidatePath('/');
  timing.set('items', committedItems.length);
  timing.flush('saved');
  return { success: true, items: committedItems };
}
