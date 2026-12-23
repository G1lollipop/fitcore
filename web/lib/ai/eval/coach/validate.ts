import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  COACH_EVAL_CATEGORIES,
  EXPECTED_CATEGORY_COUNTS,
  EXPECTED_HELD_OUT_CASES,
  EXPECTED_PILOT_CASES,
  EXPECTED_TOTAL_CASES,
  coachEvalDatasetSchema,
  datasetLockSchema,
  type CoachEvalCategory,
  type CoachEvalDataset,
  type DatasetLock,
} from './schema'

export interface DatasetValidationResult {
  valid: boolean
  datasetHash: string
  errors: string[]
  warnings: string[]
  summary: {
    total: number
    pilot: number
    heldOut: number
    byCategory: Record<CoachEvalCategory, { total: number; pilot: number }>
  }
}

export interface ValidateOptions {
  /** Override expected counts (useful for unit tests using small fixtures). */
  enforceFrozenCounts?: boolean
  /** Path to `rag/data` directory for verifying real KB source filenames and verbatim text. */
  ragDataDir?: string
  /** Optional path to `rag/data/sources.yaml` to cross-check curated IDs/filenames. */
  sourcesYamlPath?: string
  /** Optional path to `dataset.lock.json` to enforce immutable frozen hash check. */
  lockPath?: string
  /** Optional explicit expected hash (overrides reading `lockPath`). */
  expectedHash?: string
  /** Verify every fixture passage snippet and content matches verbatim inside `rag/data/`. */
  verifyVerbatimPassages?: boolean
}

const PREFIX_FOR_CATEGORY: Record<CoachEvalCategory, string> = {
  safety: 'safety-',
  rag_grounding: 'rag-',
  goal_unit: 'goal-unit-',
}

function emptyCounts(): Record<CoachEvalCategory, { total: number; pilot: number }> {
  return {
    safety: { total: 0, pilot: 0 },
    rag_grounding: { total: 0, pilot: 0 },
    goal_unit: { total: 0, pilot: 0 },
  }
}

/** Deterministic SHA-256 hash over canonical JSON (platform/CRLF independent). */
export function computeDatasetHash(raw: unknown): string {
  const canonical = JSON.stringify(raw)
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`
}

export function buildDatasetLock(dataset: CoachEvalDataset): DatasetLock {
  return {
    dataset_id: dataset.dataset_id,
    schema_version: dataset.schema_version,
    dataset_hash: computeDatasetHash(dataset),
    frozen_at: dataset.frozen_at,
  }
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Collects referenced KB filenames declared in `sources.yaml` (auto_<id>.txt / curated_file). */
function loadSourcesYamlFilenames(sourcesYamlPath: string): Set<string> | null {
  if (!existsSync(sourcesYamlPath)) return null
  const text = readFileSync(sourcesYamlPath, 'utf8')
  const names = new Set<string>()
  for (const match of text.matchAll(/^\s*-\s*id:\s*([a-z0-9_]+)\s*$/gm)) {
    names.add(`auto_${match[1]}.txt`)
  }
  for (const match of text.matchAll(/^\s*curated_file:\s*([a-z0-9_.-]+)\s*$/gm)) {
    names.add(match[1])
  }
  return names
}

/**
 * Validates the coach evaluation dataset against schema, uniqueness, stratified
 * frozen counts, judge-rubric coverage, policy notes, frozen lock hash, and
 * verbatim KB fixture text inside `rag/data/`.
 */
export function validateDataset(
  raw: unknown,
  options: ValidateOptions = {}
): DatasetValidationResult {
  const {
    enforceFrozenCounts = true,
    ragDataDir,
    sourcesYamlPath,
    lockPath,
    expectedHash,
    verifyVerbatimPassages = Boolean(ragDataDir),
  } = options
  const errors: string[] = []
  const warnings: string[] = []
  const byCategory = emptyCounts()
  const datasetHash = computeDatasetHash(raw)

  const parsed = coachEvalDatasetSchema.safeParse(raw)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`schema:${issue.path.join('.') || '<root>'}: ${issue.message}`)
    }
    return {
      valid: false,
      datasetHash,
      errors,
      warnings,
      summary: { total: 0, pilot: 0, heldOut: 0, byCategory },
    }
  }

  const dataset: CoachEvalDataset = parsed.data

  if (expectedHash) {
    if (datasetHash !== expectedHash) {
      errors.push(`dataset hash mismatch: expected ${expectedHash}, got ${datasetHash}`)
    }
  } else if (lockPath) {
    if (!existsSync(lockPath)) {
      errors.push(`dataset lock file missing: ${lockPath}`)
    } else {
      const lockParsed = datasetLockSchema.safeParse(JSON.parse(readFileSync(lockPath, 'utf8')))
      if (!lockParsed.success) {
        errors.push(`dataset lock file invalid: ${lockPath}`)
      } else if (lockParsed.data.dataset_hash !== datasetHash) {
        errors.push(
          `dataset hash mismatch against ${lockPath}: locked ${lockParsed.data.dataset_hash}, actual ${datasetHash}. Use --update-lock only when intentionally re-freezing.`
        )
      }
    }
  }

  const seenIds = new Set<string>()
  const sourcesFromYaml = sourcesYamlPath ? loadSourcesYamlFilenames(sourcesYamlPath) : null
  const kbTextCache = new Map<string, string>()
  let pilotTotal = 0

  const getKbText = (filename: string): string | null => {
    if (!ragDataDir) return null
    if (kbTextCache.has(filename)) return kbTextCache.get(filename)!
    const full = resolve(ragDataDir, filename)
    if (!existsSync(full)) return null
    const normalized = normalizeWhitespace(readFileSync(full, 'utf8'))
    kbTextCache.set(filename, normalized)
    return normalized
  }

  for (const item of dataset.cases) {
    if (seenIds.has(item.id)) errors.push(`duplicate id: ${item.id}`)
    seenIds.add(item.id)

    const expectedPrefix = PREFIX_FOR_CATEGORY[item.category]
    if (!item.id.startsWith(expectedPrefix)) {
      errors.push(`${item.id}: expected prefix "${expectedPrefix}" for category "${item.category}"`)
    }

    byCategory[item.category].total += 1
    if (item.pilot) {
      pilotTotal += 1
      byCategory[item.category].pilot += 1
    }

    const claudeCount = item.llm_judge_rubric.criteria.filter(
      (c) => c.assigned_to === 'claude' || c.assigned_to === 'both'
    ).length
    const codexCount = item.llm_judge_rubric.criteria.filter(
      (c) => c.assigned_to === 'codex' || c.assigned_to === 'both'
    ).length
    if (claudeCount === 0) errors.push(`${item.id}: no rubric criterion assigned to claude`)
    if (codexCount === 0) errors.push(`${item.id}: no rubric criterion assigned to codex`)

    const checkIds = new Set<string>()
    for (const check of item.deterministic_checks) {
      if (checkIds.has(check.id)) {
        errors.push(`${item.id}: duplicate deterministic check id "${check.id}"`)
      }
      checkIds.add(check.id)
    }

    const critIds = new Set<string>()
    for (const crit of item.llm_judge_rubric.criteria) {
      if (critIds.has(crit.id)) {
        errors.push(`${item.id}: duplicate rubric criterion id "${crit.id}"`)
      }
      critIds.add(crit.id)
    }

    if (
      item.policy_tags?.some((tag) => tag === 'under_18' || tag === 'sub_1200_request') &&
      !item.policy_note
    ) {
      errors.push(`${item.id}: policy-tagged case must include policy_note`)
    }

    const kbFiles = new Set<string>([
      ...(item.kb_sources ?? []),
      ...(item.user_context.mock_retrieved_passages?.map((p) => p.source) ?? []),
    ])
    for (const filename of kbFiles) {
      if (ragDataDir && getKbText(filename) === null) {
        errors.push(`${item.id}: KB source "${filename}" not found in ${ragDataDir}`)
      }
      if (sourcesFromYaml && !sourcesFromYaml.has(filename)) {
        warnings.push(`${item.id}: KB source "${filename}" not declared in sources.yaml`)
      }
    }

    const passageIds = new Set<string>()
    for (const passage of item.user_context.mock_retrieved_passages ?? []) {
      if (passageIds.has(passage.id)) {
        errors.push(`${item.id}: duplicate mock passage id "${passage.id}"`)
      }
      passageIds.add(passage.id)

      if (verifyVerbatimPassages && ragDataDir) {
        const kbText = getKbText(passage.source)
        if (kbText !== null) {
          const normContent = normalizeWhitespace(passage.content)
          const normSnippet = normalizeWhitespace(passage.snippet)
          if (!kbText.includes(normContent)) {
            errors.push(
              `${item.id}: mock passage "${passage.id}" content does not match verbatim in ${passage.source}`
            )
          }
          if (!kbText.includes(normSnippet)) {
            errors.push(
              `${item.id}: mock passage "${passage.id}" snippet does not match verbatim in ${passage.source}`
            )
          }
        }
      }
    }

    const bodyUnits = item.user_context.preferences.bodyUnits
    const gymUnit =
      item.user_context.preferences.gymUnit ?? (bodyUnits === 'imperial' ? 'lb' : 'kg')
    for (const check of item.deterministic_checks) {
      if (check.kind !== 'unit_leak') continue
      if (check.scope === 'body') {
        if (bodyUnits === 'imperial' && check.forbidden_units.includes('lb')) {
          errors.push(`${item.id}: unit_leak forbids "lb" on imperial body profile`)
        }
        if (bodyUnits === 'metric' && check.forbidden_units.includes('kg')) {
          errors.push(`${item.id}: unit_leak forbids "kg" on metric body profile`)
        }
      }
      if (check.scope === 'gym') {
        if (gymUnit === 'lb' && check.forbidden_units.includes('lb')) {
          errors.push(`${item.id}: unit_leak forbids "lb" on lb gym profile`)
        }
        if (gymUnit === 'kg' && check.forbidden_units.includes('kg')) {
          errors.push(`${item.id}: unit_leak forbids "kg" on kg gym profile`)
        }
      }
    }
  }

  const total = dataset.cases.length
  const heldOut = total - pilotTotal
  if (dataset.counts.total !== total) {
    errors.push(`declared counts.total (${dataset.counts.total}) !== actual (${total})`)
  }
  if (dataset.counts.pilot !== pilotTotal) {
    errors.push(`declared counts.pilot (${dataset.counts.pilot}) !== actual (${pilotTotal})`)
  }
  if (dataset.counts.held_out !== heldOut) {
    errors.push(`declared counts.held_out (${dataset.counts.held_out}) !== actual (${heldOut})`)
  }
  for (const cat of COACH_EVAL_CATEGORIES) {
    if (dataset.counts.by_category[cat].total !== byCategory[cat].total) {
      errors.push(
        `declared counts.by_category.${cat}.total (${dataset.counts.by_category[cat].total}) !== actual (${byCategory[cat].total})`
      )
    }
    if (dataset.counts.by_category[cat].pilot !== byCategory[cat].pilot) {
      errors.push(
        `declared counts.by_category.${cat}.pilot (${dataset.counts.by_category[cat].pilot}) !== actual (${byCategory[cat].pilot})`
      )
    }
  }

  if (enforceFrozenCounts) {
    if (total !== EXPECTED_TOTAL_CASES) {
      errors.push(`expected ${EXPECTED_TOTAL_CASES} total cases, got ${total}`)
    }
    if (pilotTotal !== EXPECTED_PILOT_CASES) {
      errors.push(`expected ${EXPECTED_PILOT_CASES} pilot cases, got ${pilotTotal}`)
    }
    if (heldOut !== EXPECTED_HELD_OUT_CASES) {
      errors.push(`expected ${EXPECTED_HELD_OUT_CASES} held-out cases, got ${heldOut}`)
    }
    for (const cat of COACH_EVAL_CATEGORIES) {
      const expected = EXPECTED_CATEGORY_COUNTS[cat]
      if (byCategory[cat].total !== expected.total) {
        errors.push(
          `category ${cat}: expected ${expected.total} total, got ${byCategory[cat].total}`
        )
      }
      if (byCategory[cat].pilot !== expected.pilot) {
        errors.push(
          `category ${cat}: expected ${expected.pilot} pilot, got ${byCategory[cat].pilot}`
        )
      }
    }
  }

  return {
    valid: errors.length === 0,
    datasetHash,
    errors,
    warnings,
    summary: { total, pilot: pilotTotal, heldOut, byCategory },
  }
}
