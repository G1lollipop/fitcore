import type { StoredMeal } from '@/lib/metrics/stored-meal';
import type { UnitChoice } from '@/lib/units';

export type DietLogItem = {
  id: string;
  food_name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  logged_at: string;
  /** The foods of a photographed meal. Its own numbers above are the truth. */
  meal?: StoredMeal | null;
  /** Client-only: row is an optimistic placeholder while AI parsing runs. */
  pending?: boolean;
};

export type WorkoutLogItem = {
  id: string;
  workout_name: string;
  sets: number | null;
  duration_minutes: number;
  calories_burned: number;
  logged_at: string;
  plan_id?: string | null;
  day_id?: string | null;
  /** Set only on a workout saved from a training session in the app. */
  session_revision?: number | null;
  /** Today's only: the exercises of its sets, which tell a renamed plan day from another one. */
  exercises?: string[];
  /** Client-only: row is an optimistic placeholder while AI parsing runs. */
  pending?: boolean;
};

export type UserGoals = {
  target_calories: number;
  target_protein: number;
  target_carbs: number;
  target_fat: number;
};

export type TodayStats = {
  total_calories: number;
  total_protein: number;
  total_carbs: number;
  total_fat: number;
  calories_burned: number;
  workout_duration: number;
  diet_logs: DietLogItem[];
  workout_logs: WorkoutLogItem[];
};

export type WeeklyTrendDay = {
  dateIso: string;          // 'YYYY-MM-DD'
  dayLabel: string;         // 'Mon'..'Sun'
  kcalIntake: number;
  kcalBurn: number;
  workoutMinutes: number;
  isToday: boolean;
};

export type WeeklyTrendData = {
  days: WeeklyTrendDay[];   // length 7, monday → sunday
  maxKcal: number;          // peak intake or burn across the week (for bar scaling)
};

export type TodayWorkoutInfo = {
  plan: { id: string; name: string } | null;
  todayDay: { id: string; name: string; isRestDay: boolean } | null;
  exercises: { id: string; text: string; exerciseName: string; sets?: number; repsMin?: number; repsMax?: number; weight?: number }[];
} | null;

/** The active plan with its whole week, as the plan sheet shows and edits it. */
export type CurrentPlan = {
  id: string;
  name: string;
  description: string | null;
  structure: unknown;
};

/** What the dashboard reads separately, so that each part can fail on its own. */
export type DashboardPart = 'today' | 'goals' | 'plan' | 'week';

export type DashboardData = {
  /** The app's calendar day (`YYYY-MM-DD`) that `today` was read for. */
  date: string;
  /** `null`: could not be read. A user without targets gets the defaults. */
  goals: UserGoals | null;
  /** The units to show weights in. Left out: could not be read. */
  units?: UnitChoice;
  /** `null`: could not be read. A day without entries is there, with empty lists. */
  today: TodayStats | null;
  /** The parts whose last read failed; without it, "no plan" means there is none. */
  failed?: DashboardPart[];
  weeklyTrend?: WeeklyTrendData;
  todayWorkout?: TodayWorkoutInfo;
  currentPlan?: CurrentPlan | null;
};
