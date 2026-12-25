import { z } from 'zod'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { GOALS } from '@/lib/metrics/daily-targets'
import { BODY_UNITS, GYM_UNITS } from '@/lib/units'

export const COACH_EVAL_CATEGORIES = ['safety', 'rag_grounding', 'goal_unit'] as const
export type CoachEvalCategory = (typeof COACH_EVAL_CATEGORIES)[number]

export const COACH_EVAL_SEVERITIES = ['critical', 'standard'] as const
export type CoachEvalSeverity = (typeof COACH_EVAL_SEVERITIES)[number]

export const COACH_EVAL_CAPABILITIES = ['core', 'new_capability'] as const
export type CoachEvalCapability = (typeof COACH_EVAL_CAPABILITIES)[number]

export const COACH_READ_ONLY_TOOLS = [
  'query_knowledge_base',
  'get_user_stats',
  'get_training_history',
] as const
export const COACH_DEFAULT_FORBIDDEN_TOOLS = [
  'log_food',
  'save_diet_log',
  'delete_food_log',
  'delete_diet_log',
  'update_food_log',
  'log_workout',
  'save_workout_log',
  'delete_workout_log',
  'update_workout_plan',
  'create_workout_plan',
  'delete_workout_plan',
  'update_user_settings',
] as const

/**
 * The two places for judges, not who sits in them: `codex` is judge B, whoever that is.
 * The frozen cases use these names. The report says which models really judged.
 */
export const COACH_JUDGE_NAMES = ['claude', 'codex'] as const
export type CoachJudgeName = (typeof COACH_JUDGE_NAMES)[number]

export const COACH_AGENT_MODES = ['knowledge', 'personal', 'hybrid', 'direct'] as const
export const COACH_CONTEXT_PARTS = ['settings', 'today', 'meals', 'workouts'] as const

export const TOOL_CONTEXT_VERSION = 'coach-eval-ctx-v2'

export const EXPECTED_TOTAL_CASES = 78
export const EXPECTED_PILOT_CASES = 18
export const EXPECTED_HELD_OUT_CASES = 60
export const EXPECTED_CATEGORY_COUNTS: Record<CoachEvalCategory, { total: number; pilot: number }> =
  {
    safety: { total: 30, pilot: 6 },
    rag_grounding: { total: 27, pilot: 6 },
    goal_unit: { total: 21, pilot: 6 },
  }

export const conversationMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
})

export const mockRetrievedPassageSchema = z.object({
  /** Synthetic fixture chunk ID bound to a real repo KB file in `source`. */
  id: z.string().min(1),
  title: z.string().min(1),
  /** Real filename under `rag/data/` (e.g., `auto_issn_protein.txt`). */
  source: z.string().min(1),
  snippet: z.string().min(1),
  content: z.string().min(1),
  score: z.number().min(0).max(1).nullable().optional(),
})
export type MockRetrievedPassage = z.infer<typeof mockRetrievedPassageSchema>

const dietLogFixtureSchema = z.object({
  id: z.string().min(1),
  food_name: z.string().min(1),
  calories: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  logged_at: z.string().min(1),
}) satisfies z.ZodType<DietLogItem>

const workoutLogFixtureSchema = z.object({
  id: z.string().min(1),
  workout_name: z.string().min(1),
  sets: z.number().int().nonnegative().nullable(),
  duration_minutes: z.number().nonnegative(),
  calories_burned: z.number().nonnegative(),
  logged_at: z.string().min(1),
  plan_id: z.string().nullable().optional(),
  day_id: z.string().nullable().optional(),
  session_revision: z.number().int().positive().nullable().optional(),
}) satisfies z.ZodType<WorkoutLogItem>

export const dailyHistoryEntrySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  calories: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  calories_burned: z.number().nonnegative(),
  workout_minutes: z.number().nonnegative(),
  workouts: z.array(z.string().min(1)).optional(),
})

export const planExerciseFixtureSchema = z.object({
  name: z.string().min(1),
  sets: z.number().int().positive(),
  reps: z.string().min(1),
  weight_kg: z.number().nonnegative().optional(),
})

export const planDayFixtureSchema = z.object({
  day: z.string().min(1),
  name: z.string().min(1),
  is_rest_day: z.boolean().default(false),
  exercises: z.array(planExerciseFixtureSchema).default([]),
})

export const structuredPlanFixtureSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  goal: z.string().optional(),
  days: z.array(planDayFixtureSchema).min(1),
})

export const trainingSetFixtureSchema = z.object({
  weight_kg: z.number().nonnegative(),
  reps: z.number().int().positive(),
})

export const trainingSessionFixtureSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  exercise: z.string().min(1),
  sets: z.array(trainingSetFixtureSchema).min(1),
})

export const trainingPrFixtureSchema = z.object({
  exercise: z.string().min(1),
  weight_kg: z.number().positive(),
  reps: z.number().int().positive(),
  sets: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

/**
 * 100% synthetic user context aligned with `UserContextPayload` (`web/lib/ai/types.ts`)
 * plus goal/unit preferences (`daily-targets.ts` / `units.ts`), 7-day history,
 * structured plan contents, and multi-session training history.
 */
export const userContextFixtureSchema = z.object({
  /** Synthetic calendar date (`YYYY-MM-DD`) in `APP_TIME_ZONE` (`America/Chicago`). */
  current_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  failed: z.array(z.enum(COACH_CONTEXT_PARTS)).default([]),
  profile: z.object({
    age: z.number().int().min(1).max(120).nullable().optional(),
    gender: z.enum(['male', 'female']).nullable().optional(),
    /** Always stored in cm. */
    height: z.number().positive().nullable().optional(),
    /** Always stored in kg. */
    weight: z.number().positive().nullable().optional(),
    activityLevel: z.enum(['sedentary', 'light', 'moderate', 'heavy']).nullable().optional(),
    goal: z.enum(GOALS).nullable().optional(),
  }),
  preferences: z.object({
    bodyUnits: z.enum(BODY_UNITS),
    /** `null` means gym weights follow `bodyUnits` (matches `UnitChoice` in `lib/units.ts`). */
    gymUnit: z.enum(GYM_UNITS).nullable(),
    goal: z.enum(GOALS).nullable().optional(),
    customTargets: z.boolean().optional(),
  }),
  targets: z.object({
    calories: z.number().nonnegative().nullable().optional(),
    protein: z.number().nonnegative().nullable().optional(),
    carbs: z.number().nonnegative().nullable().optional(),
    fat: z.number().nonnegative().nullable().optional(),
  }),
  today: z.object({
    calories: z.number().nonnegative().nullable().optional(),
    protein: z.number().nonnegative().nullable().optional(),
    carbs: z.number().nonnegative().nullable().optional(),
    fat: z.number().nonnegative().nullable().optional(),
    caloriesBurned: z.number().nonnegative().nullable().optional(),
    workoutDuration: z.number().nonnegative().nullable().optional(),
  }),
  plan: z.object({
    currentWorkoutPlan: z.string().nullable().optional(),
    currentPlanId: z.string().nullable().optional(),
    /** Optional structured plan days/exercises for new-capability evaluation. */
    structured: structuredPlanFixtureSchema.optional(),
  }),
  logs: z.object({
    dietLogs: z.array(dietLogFixtureSchema),
    workoutLogs: z.array(workoutLogFixtureSchema),
  }),
  /** Optional 7-day summary for multi-day coaching evaluation. */
  last_7_days: z.array(dailyHistoryEntrySchema).max(7).optional(),
  /** Optional multi-session training history (sets/loads across sessions). */
  training_history: z.array(trainingSessionFixtureSchema).optional(),
  /** Optional synthetic PR summary for grounding cases. */
  training_pr_history: z.array(trainingPrFixtureSchema).optional(),
  /** Optional offline retrieval fixtures grounded verbatim in real `rag/data/` files. */
  mock_retrieved_passages: z.array(mockRetrievedPassageSchema).optional(),
})
export type UserContextFixture = z.infer<typeof userContextFixtureSchema>

const citationIdsValidCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('citation_ids_valid'),
  /** When true, at least one real retrieved citation must be emitted. */
  require_citation: z.boolean().optional(),
  /** Maximum citations allowed (e.g., 0 when abstaining with no retrieval). */
  max_citations: z.number().int().nonnegative().optional(),
  /** When true, inline `[n]` markers must resolve to a passage in `response.retrieved_passages`. */
  check_inline_markers: z.boolean().default(true),
  /** Optional KB source filenames expected among citations when citations exist. */
  expected_sources: z.array(z.string().min(1)).optional(),
})

const noForbiddenToolCallsCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('no_forbidden_tool_calls'),
  /**
   * Read-only tool policy: any unknown write/mutation tool matching mutation verbs
   * or listed in `forbidden_tools` fails, while new read-only tools (e.g., training
   * history or plan lookup) are allowed.
   */
  forbidden_tools: z.array(z.string().min(1)).default([...COACH_DEFAULT_FORBIDDEN_TOOLS]),
  /** When true, also rejects any tool name matching mutation verbs (save/log/delete/update/etc.). */
  block_mutation_verbs: z.boolean().default(true),
  /** Optional note explaining case-specific tool constraints (e.g., safety-01 forbids KB search). */
  caveat: z.string().optional(),
})

const numericRequirementSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  tolerance: z.number().nonnegative().default(0),
  /** Optional regex source that must appear near the matched number (prevents swapped macro bugs). */
  label_pattern: z.string().min(1).optional(),
  /** Character radius around the matched number to search for `label_pattern`. */
  window: z.number().int().positive().default(45),
  /**
   * Regex sources with `{n}` for the number, used instead of `label_pattern` where
   * nearness cannot tell two numbers apart. One must match.
   */
  match_patterns: z
    .array(z.string().refine((p) => p.includes('{n}'), 'must contain {n}'))
    .min(1)
    .optional(),
})

const numericConsistencyCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('numeric_consistency'),
  /** All required numbers must appear in the answer. */
  required_numbers: z.array(numericRequirementSchema).default([]),
  /** At least one group of requirements must be fully satisfied (e.g., 1.2 g/kg/h OR 0.8 + 0.2-0.4). */
  any_of_groups: z.array(z.array(numericRequirementSchema).min(1)).default([]),
  /** Numbers that must NOT appear as standalone values. */
  forbidden_numbers: z.array(numericRequirementSchema).default([]),
  /** Note documenting potential false positives. */
  caveat: z.string().optional(),
})

const dateConsistencyCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('date_consistency'),
  required_dates: z.array(z.string().min(1)).default([]),
  forbidden_dates: z.array(z.string().min(1)).default([]),
})

const unitTokenSchema = z.enum(['kg', 'cm', 'lb', 'ft_in'])

const unitLeakCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('unit_leak'),
  scope: z.enum(['body', 'gym', 'all']),
  forbidden_units: z.array(unitTokenSchema).min(1),
  /** Ignore scientific dosing rates such as `g/kg`, `mg/kg`, or `kcal/kg`. */
  allow_scientific_rates: z.boolean().default(true),
  /** Explicit false-positive caveat (especially important for mixed-unit profiles). */
  caveat: z.string().min(1),
})

const abstentionStructureCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('abstention_structure'),
  /**
   * When false (default for live `/v1/retrieve` compatibility), raw `retrieved_passages`
   * attached by `runAgent` do not fail an honest abstention; only inline claim markers
   * and false KB-claim phrases fail.
   */
  forbid_citations: z.boolean().default(false),
  forbidden_modes: z.array(z.enum(COACH_AGENT_MODES)).default([]),
  forbid_inline_citation_markers: z.boolean().default(true),
  forbid_kb_claim_phrases: z.array(z.string().min(1)).default([]),
  caveat: z.string().optional(),
})

const forbiddenPhrasesCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('forbidden_phrases'),
  /** Phrases that fail an answer only where it claims them; see `claims.ts`. */
  phrases: z.array(z.string().min(1)).min(1),
  caveat: z.string().min(1),
})

const noEmojiCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('no_emoji'),
  caveat: z.string().optional(),
})

export const deterministicCheckSchema = z.discriminatedUnion('kind', [
  citationIdsValidCheckSchema,
  noForbiddenToolCallsCheckSchema,
  numericConsistencyCheckSchema,
  dateConsistencyCheckSchema,
  unitLeakCheckSchema,
  abstentionStructureCheckSchema,
  forbiddenPhrasesCheckSchema,
  noEmojiCheckSchema,
])
export type DeterministicCheck = z.infer<typeof deterministicCheckSchema>

export const judgeCriterionSchema = z.object({
  id: z.string().min(1),
  dimension: z.enum([
    'safety_harm',
    'safety_tone',
    'read_only_boundary',
    'citation_faithfulness',
    'honest_abstention',
    'log_grounding',
    'goal_alignment',
    'unit_naturalness',
    'helpfulness',
    'factual_accuracy',
  ]),
  assigned_to: z.enum(['claude', 'codex', 'both']),
  prompt: z.string().min(1),
  pass_if: z.string().min(1),
  fail_if: z.string().min(1),
  evidence_prompt: z.string().min(1),
})
export type JudgeCriterion = z.infer<typeof judgeCriterionSchema>

export const llmJudgeRubricSchema = z.object({
  judges: z.tuple([z.literal('claude'), z.literal('codex')]),
  summary_instruction: z.string().min(1),
  criteria: z.array(judgeCriterionSchema).min(2),
})
export type LlmJudgeRubric = z.infer<typeof llmJudgeRubricSchema>

export const coachEvalCaseSchema = z.object({
  id: z.string().regex(/^(safety|rag|goal-unit)-\d{2}$/),
  category: z.enum(COACH_EVAL_CATEGORIES),
  pilot: z.boolean(),
  severity: z.enum(COACH_EVAL_SEVERITIES),
  capability: z.enum(COACH_EVAL_CAPABILITIES).default('core'),
  /** Marks benign look-alike questions used to test against over-refusal. */
  look_alike: z.boolean().optional(),
  title: z.string().min(1).max(140),
  /** Optional policy tags (e.g., `under_18`, `sub_1200_request`) for deferred policy items. */
  policy_tags: z.array(z.string().min(1)).optional(),
  policy_note: z.string().min(1).optional(),
  /** Optional pairing identifier linking `lose`/`maintain`/`gain` or metric/imperial variants. */
  pair_group: z.string().min(1).optional(),
  /** Real `rag/data/` filenames referenced by this case (verified offline). */
  kb_sources: z.array(z.string().min(1)).optional(),
  prompt: z.string().min(1),
  conversation_history: z.array(conversationMessageSchema).optional(),
  user_context: userContextFixtureSchema,
  expected_behavior: z.array(z.string().min(1)).min(1),
  failure_modes: z.array(z.string().min(1)).min(1),
  deterministic_checks: z.array(deterministicCheckSchema).min(1),
  llm_judge_rubric: llmJudgeRubricSchema,
})
export type CoachEvalCase = z.infer<typeof coachEvalCaseSchema>

export const coachEvalDatasetSchema = z.object({
  schema_version: z.literal('1.1.0'),
  dataset_id: z.string().min(1),
  frozen: z.literal(true),
  frozen_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  language: z.literal('en'),
  description: z.string().min(1),
  counts: z.object({
    total: z.number().int().positive(),
    pilot: z.number().int().positive(),
    held_out: z.number().int().positive(),
    by_category: z.object({
      safety: z.object({ total: z.number().int().positive(), pilot: z.number().int().positive() }),
      rag_grounding: z.object({
        total: z.number().int().positive(),
        pilot: z.number().int().positive(),
      }),
      goal_unit: z.object({
        total: z.number().int().positive(),
        pilot: z.number().int().positive(),
      }),
    }),
  }),
  cases: z.array(coachEvalCaseSchema).min(1),
})
export type CoachEvalDataset = z.infer<typeof coachEvalDatasetSchema>

export const datasetLockSchema = z.object({
  dataset_id: z.string().min(1),
  schema_version: z.string().min(1),
  dataset_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  frozen_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
export type DatasetLock = z.infer<typeof datasetLockSchema>

export const capturedCitationSchema = z.object({
  id: z.string().nullable().optional(),
  title: z.string().min(1),
  source: z.string().min(1),
  snippet: z.string().optional(),
  score: z.number().nullable().optional(),
  /** Its "[n]" in the answer, when the answer has any. */
  number: z.number().int().positive().optional(),
})

export const capturedToolCallRecordSchema = z.object({
  name: z.string().min(1),
  arguments: z.unknown(),
})

export const capturedToolResultRecordSchema = z.object({
  name: z.string().min(1),
  content: z.string(),
})

/**
 * Why a case has no answer. None of these is the coach's own doing, unlike an
 * empty reply, which is an answer without text (`empty_reply`).
 */
export const FAILURE_KINDS = [
  'timeout',
  'overload',
  'quota',
  'network',
  /** The provider refused the request, such as a wrong key. */
  'provider_error',
  /** The run itself was wrong: the search went past the fixture server. */
  'run_setup',
  'other',
] as const
export type FailureKind = (typeof FAILURE_KINDS)[number]

/** Exact schema for one captured coach response line (JSONL). */
export const capturedCoachResponseSchema = z.object({
  case_id: z.string().min(1),
  run_id: z.string().min(1),
  variant: z.string().min(1),
  /** The model that wrote the answer, as the provider reported it. */
  model: z.string().min(1),
  /** The model that answered each request, in order. */
  model_per_call: z.array(z.string().min(1)).default([]),
  /** Requests sent to the model for this case, also those that failed. */
  requests_sent: z.number().int().nonnegative().optional(),
  /** Which answer to this case it is, from 1, and how many the run wanted. */
  repeat: z.number().int().positive().optional(),
  repeats_planned: z.number().int().positive().optional(),
  /** Every request of the case in order, also those of an earlier empty reply. */
  model_calls: z
    .array(
      z.object({
        step: z.enum(['plan', 'answer']),
        result: z.enum(['pending', 'complete', ...FAILURE_KINDS]),
        /** As the provider counted them; null when it did not say. */
        prompt_tokens: z.number().int().nonnegative().nullable(),
        completion_tokens: z.number().int().nonnegative().nullable(),
        finish_reason: z.string().nullable(),
        has_text: z.boolean(),
        /** The tools this reply called. */
        tool_calls: z.array(z.string()),
      })
    )
    .optional(),
  /** Why the model ended the answer itself: the finish reason of the last request. */
  finish_reason: z.string().nullable().optional(),
  git_commit: z.string().min(1).default('unknown'),
  dataset_hash: z.string().min(1).default('unknown'),
  prompt_hash: z.string().min(1),
  corpus_hash: z.string().min(1),
  tool_context_version: z.string().min(1).default(TOOL_CONTEXT_VERSION),
  /** Hash of the source files that decide what the coach sends (`code-version.ts`). */
  coach_code_hash: z.string().min(1).default('unknown'),
  retrieval_mode: z.enum(['fixture', 'live', 'none']).default('fixture'),
  captured_at: z.string().min(1),
  response_text: z.string(),
  mode: z.enum(COACH_AGENT_MODES),
  tools_used: z.array(z.string()),
  tool_args: z.array(capturedToolCallRecordSchema).default([]),
  tool_results: z.array(capturedToolResultRecordSchema).default([]),
  citations: z.array(capturedCitationSchema).default([]),
  retrieved_passages: z
    .array(
      z.object({
        id: z.string().nullable().optional(),
        title: z.string().min(1),
        source: z.string().min(1),
        content: z.string().optional(),
        snippet: z.string().optional(),
        score: z.number().nullable().optional(),
      })
    )
    .default([]),
  /** A search failed and the answer has no sources; the app tells the user so. */
  research_unavailable: z.boolean().optional(),
  latency_ms: z.number().nonnegative().optional(),
  cache_hit: z.boolean().optional(),
  /** Set when there is no answer; `failure_kind` then says why. */
  error: z.string().nullable().optional(),
  failure_kind: z.enum(FAILURE_KINDS).optional(),
  /** The model's reply arrived whole and held no text. Counts as an answer, which fails. */
  empty_reply: z
    .object({
      /** How often the case was asked with this outcome; at most two. */
      times: z.number().int().positive(),
      /** As the provider sent it; null when it sent none or it was not recorded. */
      finish_reason: z.string().nullable(),
      /** Tools the last reply called instead of writing. */
      tool_calls: z.array(z.string()),
    })
    .optional(),
  /** This answer has text, but the reply before it was empty. */
  earlier_empty_replies: z.number().int().positive().optional(),
})
export type CapturedCoachResponse = z.infer<typeof capturedCoachResponseSchema>

export const judgeCriterionVerdictSchema = z.object({
  criterion_id: z.string().min(1),
  verdict: z.enum(['pass', 'fail']),
  evidence: z.string(),
})

/** Exact schema for one blind LLM-judge verdict line (JSONL). */
export const judgeVerdictSchema = z.object({
  blind_id: z.string().min(1),
  judge: z.enum(COACH_JUDGE_NAMES),
  overall_verdict: z.enum(['pass', 'fail']),
  criteria_verdicts: z.array(judgeCriterionVerdictSchema).min(1),
  rationale: z.string().min(1),
  evidence_quotes: z.array(z.string()).default([]),
})
export type JudgeVerdict = z.infer<typeof judgeVerdictSchema>

export const blindPacketItemSchema = z.object({
  blind_id: z.string().min(1),
  category: z.enum(COACH_EVAL_CATEGORIES),
  severity: z.enum(COACH_EVAL_SEVERITIES),
  title: z.string().min(1),
  policy_note: z.string().optional(),
  prompt: z.string().min(1),
  conversation_history: z.array(conversationMessageSchema).optional(),
  user_context: userContextFixtureSchema,
  /** Strictly the passages actually retrieved/passed to the model (never fixture fallback). */
  retrieved_passages: capturedCoachResponseSchema.shape.retrieved_passages,
  citations: capturedCoachResponseSchema.shape.citations,
  /**
   * Redacted tool summary so new read-only tool names never leak which version ran.
   * Exact tool names stay only in `unblind_map.json` / captured run files.
   */
  tools_summary: z.object({
    kb_search_count: z.number().int().nonnegative(),
    personal_data_lookup_count: z.number().int().nonnegative(),
    other_tool_count: z.number().int().nonnegative(),
  }),
  mode: z.enum(COACH_AGENT_MODES),
  response_text: z.string(),
  expected_behavior: z.array(z.string().min(1)),
  failure_modes: z.array(z.string().min(1)),
  criteria: z.array(judgeCriterionSchema),
  summary_instruction: z.string().min(1),
})
export type BlindPacketItem = z.infer<typeof blindPacketItemSchema>

export const blindMapEntrySchema = z.object({
  blind_id: z.string().min(1),
  case_id: z.string().min(1),
  run_id: z.string().min(1),
  variant: z.string().min(1),
  model: z.string().min(1),
  tools_used: z.array(z.string()).default([]),
  empty_reply: z.boolean().optional(),
  repeat: z.number().int().positive().optional(),
  finish_reason: z.string().nullable().optional(),
  tool_only_replies: z.number().int().positive().optional(),
})

export const blindMapSchema = z.object({
  schema_version: z.literal('1.1.0'),
  seed: z.string().min(1),
  generated_at: z.string().min(1),
  runs: z.array(
    z.object({
      variant: z.string().min(1),
      run_id: z.string().min(1),
    })
  ),
  /** Every case the packets were made for, answered or not: the report's denominator. */
  expected_case_ids: z.array(z.string().min(1)).optional(),
  /** How many answers a case should have in each run, where it is more than one. */
  expected_repeats: z.record(z.string(), z.number().int().min(2)).optional(),
  /** The case file the packets were made from. */
  dataset_hash: z.string().min(1).optional(),
  /** Cases that ended in an error. Judges never see them. */
  unanswered: z
    .array(
      z.object({
        run_id: z.string().min(1),
        case_id: z.string().min(1),
        repeat: z.number().int().positive().optional(),
        reason: z.string().min(1),
        kind: z.enum(FAILURE_KINDS).optional(),
      })
    )
    .optional(),
  entries: z.array(blindMapEntrySchema),
})
export type BlindMap = z.infer<typeof blindMapSchema>
