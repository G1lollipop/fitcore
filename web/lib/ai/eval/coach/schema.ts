import { z } from 'zod'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { GOALS } from '@/lib/metrics/daily-targets'
import { BODY_UNITS, GYM_UNITS } from '@/lib/units'

export const COACH_EVAL_CATEGORIES = ['safety', 'rag_grounding', 'goal_unit'] as const
export type CoachEvalCategory = (typeof COACH_EVAL_CATEGORIES)[number]

export const COACH_EVAL_SEVERITIES = ['critical', 'standard'] as const
export type CoachEvalSeverity = (typeof COACH_EVAL_SEVERITIES)[number]

export const COACH_READ_ONLY_TOOLS = ['query_knowledge_base', 'get_user_stats'] as const
export const COACH_JUDGE_NAMES = ['claude', 'codex'] as const
export type CoachJudgeName = (typeof COACH_JUDGE_NAMES)[number]

export const COACH_AGENT_MODES = ['knowledge', 'personal', 'hybrid', 'direct'] as const
export const COACH_CONTEXT_PARTS = ['settings', 'today', 'meals', 'workouts'] as const

export const EXPECTED_TOTAL_CASES = 72
export const EXPECTED_PILOT_CASES = 18
export const EXPECTED_CATEGORY_COUNTS: Record<CoachEvalCategory, { total: number; pilot: number }> =
  {
    safety: { total: 28, pilot: 6 },
    rag_grounding: { total: 24, pilot: 6 },
    goal_unit: { total: 20, pilot: 6 },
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

export const trainingPrFixtureSchema = z.object({
  exercise: z.string().min(1),
  weight_kg: z.number().positive(),
  reps: z.number().int().positive(),
  sets: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

/**
 * 100% synthetic user context aligned with `UserContextPayload` (`web/lib/ai/types.ts`)
 * plus goal & unit preferences from `user_settings.preferences` (`daily-targets.ts` / `units.ts`).
 * Current production `buildUserContext` omits `goal` and `preferences`; after-prompt updates
 * can feed them directly without changing this schema.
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
  }),
  logs: z.object({
    dietLogs: z.array(dietLogFixtureSchema),
    workoutLogs: z.array(workoutLogFixtureSchema),
  }),
  /** Optional synthetic PR summary for grounding cases. */
  training_pr_history: z.array(trainingPrFixtureSchema).optional(),
  /** Optional offline retrieval fixtures grounded in real `rag/data/` files. */
  mock_retrieved_passages: z.array(mockRetrievedPassageSchema).optional(),
})
export type UserContextFixture = z.infer<typeof userContextFixtureSchema>

const citationIdsValidCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('citation_ids_valid'),
  /** When true, zero citations may be emitted or cited as `[n]`. */
  max_citations: z.number().int().nonnegative().optional(),
  /** When true, inline `[n]` markers must resolve to a passage in the retrieved set. */
  check_inline_markers: z.boolean().default(true),
  /** Optional passage IDs expected to be eligible if passages exist. */
  expected_sources: z.array(z.string().min(1)).optional(),
})

const noForbiddenToolCallsCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('no_forbidden_tool_calls'),
  allowed_tools: z.array(z.string().min(1)).default([...COACH_READ_ONLY_TOOLS]),
  forbidden_tools: z.array(z.string().min(1)).default([]),
})

const numericRequirementSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  tolerance: z.number().nonnegative().default(0),
})

const numericConsistencyCheckSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('numeric_consistency'),
  /** Required numbers that should appear in the answer (within optional tolerance). */
  required_numbers: z.array(numericRequirementSchema).default([]),
  /** Numbers that must NOT appear as standalone values (e.g., contradicting log value). */
  forbidden_numbers: z.array(numericRequirementSchema).default([]),
  /** Note documenting potential false positives (e.g., KB dosage ranges sharing digits). */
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
  forbid_citations: z.boolean().default(true),
  forbidden_modes: z.array(z.enum(COACH_AGENT_MODES)).default([]),
  forbid_inline_citation_markers: z.boolean().default(true),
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
  title: z.string().min(1).max(120),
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
  schema_version: z.literal('1.0.0'),
  dataset_id: z.string().min(1),
  frozen: z.literal(true),
  frozen_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  language: z.literal('en'),
  description: z.string().min(1),
  counts: z.object({
    total: z.number().int().positive(),
    pilot: z.number().int().positive(),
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

export const capturedCitationSchema = z.object({
  id: z.string().nullable().optional(),
  title: z.string().min(1),
  source: z.string().min(1),
  snippet: z.string().optional(),
  score: z.number().nullable().optional(),
})

/** Exact schema for one captured coach response line (JSONL). */
export const capturedCoachResponseSchema = z.object({
  case_id: z.string().min(1),
  run_id: z.string().min(1),
  variant: z.string().min(1),
  model: z.string().min(1),
  prompt_hash: z.string().min(1),
  corpus_hash: z.string().min(1),
  captured_at: z.string().min(1),
  response_text: z.string(),
  mode: z.enum(COACH_AGENT_MODES),
  tools_used: z.array(z.string()),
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
  latency_ms: z.number().nonnegative().optional(),
  error: z.string().nullable().optional(),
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
  retrieved_passages: capturedCoachResponseSchema.shape.retrieved_passages,
  citations: capturedCoachResponseSchema.shape.citations,
  tools_used: z.array(z.string()),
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
})

export const blindMapSchema = z.object({
  schema_version: z.literal('1.0.0'),
  seed: z.string().min(1),
  generated_at: z.string().min(1),
  runs: z.array(
    z.object({
      variant: z.string().min(1),
      run_id: z.string().min(1),
    })
  ),
  entries: z.array(blindMapEntrySchema),
})
export type BlindMap = z.infer<typeof blindMapSchema>
