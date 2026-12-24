'use server';

import { supabase } from '@/lib/supabaseClient';
import { addDays, getTodayDate, weekdayIndex } from '@/lib/utils/date';
import { getUserIdOrNull } from '@/lib/auth/require-user';
import { calculateTodayWorkout } from '@/lib/plans/today-workout';
import { goalsFromSettings, toUserGoals } from '@/lib/metrics/goals';
import { unitsFromPreferences } from '@/lib/metrics/daily-targets';
import { sumMacros } from '@/lib/metrics/macros';
import type { UnitChoice } from '@/lib/units';
import type {
  CurrentPlan,
  DashboardData,
  DashboardPart,
  DietLogItem,
  TodayStats,
  TodayWorkoutInfo,
  UserGoals,
  WeeklyTrendData,
  WeeklyTrendDay,
  WorkoutLogItem,
} from './types';

/** Shape of the `user_settings → workout_plans` join (plan body is JSON). */
type TodaySettingsJoin = {
  current_plan_start_date: string | null;
  preferences: unknown;
  workout_plans: CurrentPlan | null;
};

type PlanParts = { currentPlan: CurrentPlan | null; todayWorkout: TodayWorkoutInfo };
/** The units come with both reads of the settings row, so that one failing does not hide them. */
type PlanData = { plan: PlanParts; units: UnitChoice };

const NO_PLAN: PlanParts = { currentPlan: null, todayWorkout: null };

/** The active plan, and today's slice of it. `null` when it could not be read. */
async function getPlanData(userId: string, today: string): Promise<PlanData | null> {
  try {
    const queryResult = await supabase
      .from('user_settings')
      .select(`
        current_plan_start_date,
        preferences,
        workout_plans!current_plan_id (
          id,
          name,
          description,
          structure
        )
      `)
      .eq('user_id', userId)
      .single();

    const settingsWithPlan = queryResult.data as unknown as TodaySettingsJoin | null;
    const error = queryResult.error;

    if (error && error.code !== 'PGRST116') {
      console.warn('[getPlanData] Failed to fetch user settings', { error: error.message });
      return null;
    }

    const units = unitsFromPreferences(settingsWithPlan?.preferences);
    if (!settingsWithPlan?.workout_plans) {
      return { plan: NO_PLAN, units };
    }

    const plan = settingsWithPlan.workout_plans;

    // Single source of truth for the (rest-day aware) day-selection + exercise
    // formatting logic. The weekday comes from the app's calendar day (not the
    // server clock's local weekday) so it matches the `date` logs are written to.
    const result = calculateTodayWorkout(plan.structure, weekdayIndex(today));
    if (!result) {
      return {
        plan: {
          currentPlan: plan,
          todayWorkout: { plan: { id: plan.id, name: plan.name }, todayDay: null, exercises: [] },
        },
        units,
      };
    }

    const todayWorkout: TodayWorkoutInfo = {
      plan: {
        id: plan.id,
        name: plan.name,
      },
      todayDay: result.todayDay
        ? {
            id: `today-${result.dayIndex}`,
            name: result.isRestDay ? 'Rest day' : result.todayDay.name ?? '',
            isRestDay: result.isRestDay,
          }
        : null,
      exercises: result.exercises.map((e) => ({
        id: e.id,
        text: e.text,
        exerciseName: e.exerciseName,
        sets: e.sets ?? undefined,
        repsMin: e.repsMin ?? undefined,
        repsMax: e.repsMax ?? undefined,
        weight: e.weight ?? undefined,
      })),
    };
    return { plan: { currentPlan: plan, todayWorkout }, units };
  } catch (error) {
    console.error('[getPlanData] Error', { error: String(error) });
    return null;
  }
}

/** The user's targets (defaults where none are set) and units. `null` when they could not be read. */
async function getUserGoals(
  userId: string
): Promise<{ goals: UserGoals; units: UnitChoice } | null> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('target_calories, target_protein, target_carbs, target_fat, preferences')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('[getUserGoals] Query error:', error.message);
    return null;
  }

  return {
    goals: toUserGoals(goalsFromSettings(data)),
    units: unitsFromPreferences(data?.preferences),
  };
}

const TREND_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

type TrendTotals = { intake: number; burn: number; minutes: number };

/**
 * Shape the Monday→Sunday week containing `today` into 7 trend cells.
 *
 * Everything is derived from the app's calendar day (`getTodayDate`) with pure
 * date-string arithmetic — never from the server clock's local date — so the
 * week, the `isToday` marker and the per-day keys line up with the `date`
 * column the log writes use, whatever time zone the server runs in.
 */
function buildTrend(today: string, byDate: Map<string, TrendTotals>): WeeklyTrendData {
  const todayIndex = weekdayIndex(today);
  const monday = addDays(today, -todayIndex);
  let maxKcal = 0;

  const days: WeeklyTrendDay[] = TREND_DAY_LABELS.map((label, i) => {
    const dateIso = addDays(monday, i);
    const row = byDate.get(dateIso);
    const kcalIntake = row?.intake ?? 0;
    const kcalBurn = row?.burn ?? 0;
    maxKcal = Math.max(maxKcal, kcalIntake, kcalBurn);
    return {
      dateIso,
      dayLabel: label,
      kcalIntake,
      kcalBurn,
      workoutMinutes: row?.minutes ?? 0,
      isToday: i === todayIndex,
    };
  });

  return { days, maxKcal };
}

/**
 * Pulls the current week's daily_stats in a single query and shapes it as
 * 7 ordered (monday→sunday) trend cells with intake, burn, and workout
 * minutes per day. Used by the dashboard bento weekly heat-row. `null` when it
 * could not be read. `totals` are today's, added up from the entries: they
 * replace the cached row for today, which can be out of date.
 */
async function getWeeklyTrend(
  userId: string,
  today: string,
  totals: Promise<TodayStats | null>
): Promise<WeeklyTrendData | null> {
  const monday = addDays(today, -weekdayIndex(today));

  const { data, error } = await supabase
    .from('daily_stats')
    .select('date, total_calories, calories_burned, workout_duration')
    .eq('user_id', userId)
    .gte('date', monday)
    .lte('date', addDays(monday, 6));

  if (error) {
    console.error('[getWeeklyTrend] Query error:', error);
    return null;
  }

  const byDate = new Map<string, TrendTotals>();
  (data ?? []).forEach((row) => {
    byDate.set(row.date, {
      intake: row.total_calories ?? 0,
      burn: row.calories_burned ?? 0,
      minutes: row.workout_duration ?? 0,
    });
  });
  const stats = await totals;
  if (stats) {
    byDate.set(today, {
      intake: stats.total_calories,
      burn: stats.calories_burned,
      minutes: stats.workout_duration,
    });
  }

  return buildTrend(today, byDate);
}

/**
 * Today's entries and their totals. The totals are added up from the rows, never
 * read from the `daily_stats` cache: refreshing that cache can fail after a save,
 * and Today would then disagree with its own list. `null` when a read failed.
 */
async function getTodayStats(userId: string, today: string): Promise<TodayStats | null> {
  const [dietLogsResult, workoutLogsResult] = await Promise.all([
    supabase
      .from('food_logs')
      .select('id, food_name, calories, protein, carbs, fat, logged_at, meal')
      .eq('user_id', userId)
      .eq('date', today)
      .order('logged_at', { ascending: true }),
    supabase
      .from('workout_logs')
      .select('id, workout_name, sets, duration_minutes, calories_burned, plan_id, day_id, session_revision, logged_at, workout_set_logs(exercise_name)')
      .eq('user_id', userId)
      .eq('date', today)
      .order('logged_at', { ascending: true }),
  ]);

  const error = dietLogsResult.error ?? workoutLogsResult.error;
  if (error) {
    console.error('[getTodayStats] Query error:', JSON.stringify(error, null, 2));
    return null;
  }

  const dietLogs = (dietLogsResult.data as DietLogItem[] | null) ?? [];
  const workoutLogs = (workoutLogsResult.data ?? []).map(({ workout_set_logs: sets, ...log }): WorkoutLogItem => ({
    ...(log as WorkoutLogItem),
    ...(sets?.length && { exercises: [...new Set(sets.map((set) => set.exercise_name))] }),
  }));
  const eaten = sumMacros(dietLogs);
  return {
    total_calories: eaten.calories,
    total_protein: eaten.protein,
    total_carbs: eaten.carbs,
    total_fat: eaten.fat,
    calories_burned: workoutLogs.reduce((sum, log) => sum + (log.calories_burned ?? 0), 0),
    workout_duration: workoutLogs.reduce((sum, log) => sum + (log.duration_minutes ?? 0), 0),
    diet_logs: dietLogs,
    workout_logs: workoutLogs,
  };
}

/**
 * Everything Today shows. A part that cannot be read comes back empty-handed
 * and is named in `failed`; the others are still returned. `null` only when
 * nobody is signed in.
 */
export async function getDashboardData(): Promise<DashboardData | null> {
  const userId = await getUserIdOrNull();
  if (!userId) return null;

  const today = getTodayDate();

  const todayStats = getTodayStats(userId, today);
  const [goalData, stats, weeklyTrend, planData] = await Promise.all([
    getUserGoals(userId),
    todayStats,
    getWeeklyTrend(userId, today, todayStats),
    getPlanData(userId, today),
  ]);

  const failed: DashboardPart[] = [];
  if (!stats) failed.push('today');
  if (!goalData) failed.push('goals');
  if (!planData) failed.push('plan');
  if (!weeklyTrend) failed.push('week');

  return {
    date: today,
    goals: goalData?.goals ?? null,
    units: goalData?.units ?? planData?.units,
    failed,
    today: stats,
    weeklyTrend: weeklyTrend ?? undefined,
    ...(planData?.plan ?? NO_PLAN),
  };
}
