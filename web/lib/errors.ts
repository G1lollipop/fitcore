/**
 * Stable error codes returned by server actions in the `{ success: false,
 * error }` shape. Server code must not embed user-facing language: it returns
 * one of these codes (or a raw technical string for unexpected DB errors),
 * and the client maps the code to a localized message via `tError`.
 */
export const ActionError = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  /** Supabase Auth gave no answer, so nobody knows who is asking. */
  AUTH_UNAVAILABLE: 'AUTH_UNAVAILABLE',
  FORBIDDEN: 'FORBIDDEN',
  MISSING_PARAMS: 'MISSING_PARAMS',
  MISSING_FOOD_DATA: 'MISSING_FOOD_DATA',
  MISSING_ORIGINAL_ID: 'MISSING_ORIGINAL_ID',
  AI_PARSE_FAILED: 'AI_PARSE_FAILED',
  AI_PARSE_EMPTY: 'AI_PARSE_EMPTY',
  /** The AI gave a workout impossible numbers; nothing was saved. */
  AI_WORKOUT_IMPLAUSIBLE: 'AI_WORKOUT_IMPLAUSIBLE',
  QUICK_LOG_TOO_LONG: 'QUICK_LOG_TOO_LONG',
  /** Every AI model was out of quota, unavailable, or too slow. */
  AI_UNAVAILABLE: 'AI_UNAVAILABLE',
  /** Not an image, or one that cannot be opened. */
  PHOTO_UNUSABLE: 'PHOTO_UNUSABLE',
  PHOTO_TOO_LARGE: 'PHOTO_TOO_LARGE',
  /** The AI failed on a meal photo, or gave no usable answer. */
  PHOTO_READ_FAILED: 'PHOTO_READ_FAILED',
  PHOTO_NO_FOOD: 'PHOTO_NO_FOOD',
  DB_INSERT_FAILED: 'DB_INSERT_FAILED',
  DB_UPDATE_FAILED: 'DB_UPDATE_FAILED',
  DB_DELETE_FAILED: 'DB_DELETE_FAILED',
  RECORD_NOT_FOUND: 'RECORD_NOT_FOUND',
  /** The workout was trained in the app, so deleting it has to be confirmed. */
  WORKOUT_HAS_SETS: 'WORKOUT_HAS_SETS',
  /** An Undo by someone other than the user who deleted the entry. */
  DIFFERENT_USER: 'DIFFERENT_USER',
  ORIGINAL_RECORD_GONE: 'ORIGINAL_RECORD_GONE',
  PLAN_NOT_FOUND: 'PLAN_NOT_FOUND',
  PLAN_READ_FAILED: 'PLAN_READ_FAILED',
  /** The plan is stored, but could not be made the current one. */
  PLAN_NOT_ACTIVE: 'PLAN_NOT_ACTIVE',
  /** A slow request finished after another plan became current; nothing was stored. */
  PLAN_SUPERSEDED: 'PLAN_SUPERSEDED',
  /** It is not the plan any more that the change was made for. */
  PLAN_CHANGED: 'PLAN_CHANGED',
  PLAN_REQUEST_TOO_LONG: 'PLAN_REQUEST_TOO_LONG',
  /** The current week is too long to send to the AI. */
  PLAN_WEEK_TOO_LONG: 'PLAN_WEEK_TOO_LONG',
  /** The day or time chosen for an entry is not a real one. */
  LOG_TIME_INVALID: 'LOG_TIME_INVALID',
  /** The day and time chosen for an entry have not come yet. */
  LOG_TIME_FUTURE: 'LOG_TIME_FUTURE',
  SAVE_FAILED: 'SAVE_FAILED',
  /** The user's units could not be read; nothing was sent to the AI. */
  SETTINGS_READ_FAILED: 'SETTINGS_READ_FAILED',
  /** The accepted targets are not what the profile and goal give; nothing was saved. */
  TARGETS_OUTDATED: 'TARGETS_OUTDATED',
  /** A weight-loss goal for someone who is not offered a deficit; nothing was saved. */
  GOAL_UNAVAILABLE: 'GOAL_UNAVAILABLE',
  /** A different version of the same record is already stored; nothing was overwritten. */
  SAVE_CONFLICT: 'SAVE_CONFLICT',
  /** A guest (demo) account has used its AI allowance. */
  DEMO_LIMIT_REACHED: 'DEMO_LIMIT_REACHED',
  /** All guest accounts together have used today's AI allowance. */
  DEMO_DAILY_LIMIT: 'DEMO_DAILY_LIMIT',
  /** A guest (demo) account could not be started. */
  DEMO_UNAVAILABLE: 'DEMO_UNAVAILABLE',
  /** The session could not be ended, so the guest is still signed in. */
  SIGN_OUT_FAILED: 'SIGN_OUT_FAILED',

  // Validation (Zod) codes
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  FOOD_NAME_REQUIRED: 'FOOD_NAME_REQUIRED',
  FOOD_NAME_TOO_LONG: 'FOOD_NAME_TOO_LONG',
  WORKOUT_NAME_REQUIRED: 'WORKOUT_NAME_REQUIRED',
  WORKOUT_NAME_TOO_LONG: 'WORKOUT_NAME_TOO_LONG',
  AGE_INVALID: 'AGE_INVALID',
  HEIGHT_INVALID: 'HEIGHT_INVALID',
  WEIGHT_INVALID: 'WEIGHT_INVALID',
  PLAN_NAME_REQUIRED: 'PLAN_NAME_REQUIRED',
  PLAN_NAME_TOO_LONG: 'PLAN_NAME_TOO_LONG',
  FREQUENCY_INVALID: 'FREQUENCY_INVALID',
  CALORIE_TARGET_INVALID: 'CALORIE_TARGET_INVALID',
  MACRO_TARGET_INVALID: 'MACRO_TARGET_INVALID',
} as const

/** The demo's AI actions are used up. Trying again cannot help, an account can. */
export const isDemoLimit = (code: string | undefined): boolean =>
  code === ActionError.DEMO_LIMIT_REACHED || code === ActionError.DEMO_DAILY_LIMIT
