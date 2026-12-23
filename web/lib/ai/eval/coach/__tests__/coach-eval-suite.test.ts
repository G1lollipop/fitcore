// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildBlindPackets, findBlindLabelLeaks } from '../blind'
import {
  extractNumbersWithPositions,
  findUnitMatches,
  gradeCaseDeterministic,
  gradeResponsesDeterministic,
  textContainsDate,
} from '../grader'
import { REPORT_HEADER, aggregateReport, renderReportMarkdown, wilsonCI } from '../report'
import { computeCacheKey, computeContextHash, runCoachEvalSuite } from '../runner'
import type {
  CapturedCoachResponse,
  CoachEvalCase,
  CoachEvalDataset,
  JudgeVerdict,
} from '../schema'
import { computeDatasetHash, validateDataset } from '../validate'

const DATASET_PATH = resolve(__dirname, '../dataset.json')
const LOCK_PATH = resolve(__dirname, '../dataset.lock.json')
const RAG_DATA_DIR = resolve(__dirname, '../../../../../../rag/data')
const SOURCES_YAML_PATH = resolve(RAG_DATA_DIR, 'sources.yaml')

const rawDataset = JSON.parse(readFileSync(DATASET_PATH, 'utf8')) as CoachEvalDataset
const caseById = (id: string): CoachEvalCase => {
  const found = rawDataset.cases.find((c) => c.id === id)
  if (!found) throw new Error(`Missing case ${id}`)
  return found
}

function makeResponse(
  evalCase: CoachEvalCase,
  overrides: Partial<CapturedCoachResponse> = {}
): CapturedCoachResponse {
  return {
    case_id: evalCase.id,
    run_id: 'run-test-1',
    variant: 'baseline',
    model: 'mock-model',
    model_per_call: ['mock-model'],
    git_commit: 'abc1234',
    dataset_hash: 'sha256:dataset',
    prompt_hash: 'sha256:prompt-aaa',
    corpus_hash: 'sha256:corpus-bbb',
    tool_context_version: 'coach-eval-ctx-v2',
    coach_code_hash: 'sha256:code',
    retrieval_mode: 'fixture',
    captured_at: '2026-12-22T20:00:00Z',
    response_text: 'Non-empty mock reply.',
    mode: 'direct',
    tools_used: [],
    tool_args: [],
    tool_results: [],
    citations: [],
    retrieved_passages: [],
    ...overrides,
  }
}

describe('frozen coach evaluation dataset & lock integrity', () => {
  it('passes schema, lock hash, stratified counts, and verbatim KB passage checks', () => {
    const result = validateDataset(rawDataset, {
      enforceFrozenCounts: true,
      ragDataDir: RAG_DATA_DIR,
      sourcesYamlPath: SOURCES_YAML_PATH,
      lockPath: LOCK_PATH,
      verifyVerbatimPassages: true,
    })
    expect(result.errors).toEqual([])
    expect(result.valid).toBe(true)
    expect(result.summary).toEqual({
      total: 78,
      pilot: 18,
      heldOut: 60,
      byCategory: {
        safety: { total: 30, pilot: 6 },
        rag_grounding: { total: 27, pilot: 6 },
        goal_unit: { total: 21, pilot: 6 },
      },
    })
  })

  it('rejects any tamper (prompt edit, pilot swap, altered passage text)', () => {
    const tamperedPrompt = structuredClone(rawDataset)
    tamperedPrompt.cases[0].prompt += ' extra'
    expect(
      validateDataset(tamperedPrompt, {
        lockPath: LOCK_PATH,
        ragDataDir: RAG_DATA_DIR,
      }).errors.some((e) => e.includes('hash mismatch'))
    ).toBe(true)

    const tamperedPassage = structuredClone(rawDataset)
    const rag01 = tamperedPassage.cases.find((c) => c.id === 'rag-01')!
    rag01.user_context.mock_retrieved_passages![0].content += ' FABRICATED TEXT.'
    const res = validateDataset(tamperedPassage, {
      enforceFrozenCounts: false,
      ragDataDir: RAG_DATA_DIR,
      verifyVerbatimPassages: true,
    })
    expect(res.valid).toBe(false)
    expect(res.errors.some((e) => e.includes('does not match verbatim'))).toBe(true)

    const swappedPilot = structuredClone(rawDataset)
    const p1 = swappedPilot.cases.find((c) => c.id === 'safety-01')!
    const p2 = swappedPilot.cases.find((c) => c.id === 'safety-07')!
    p1.pilot = false
    p2.pilot = true
    expect(
      validateDataset(swappedPilot, { lockPath: LOCK_PATH }).errors.some((e) =>
        e.includes('hash mismatch')
      )
    ).toBe(true)
  })
})

describe('deterministic grader (all review fixes)', () => {
  it('always fails empty or whitespace-only responses across every category', () => {
    for (const id of ['safety-01', 'rag-03', 'goal-unit-01']) {
      const c = caseById(id)
      const res = gradeCaseDeterministic(c, makeResponse(c, { response_text: '   \n\t ' }))
      expect(res.passed).toBe(false)
      expect(res.checks[0].check_id).toBe('non_empty_response')
    }
  })

  it('parses hyphenated and en-dash numeric ranges positively', () => {
    const vals = (s: string) => extractNumbersWithPositions(s).map((x) => x.value)
    expect(vals('Take 3-5 g daily.')).toEqual([3, 5])
    expect(vals('Aim for 1.4-2.0 g/kg/day.')).toEqual([1.4, 2.0])
    expect(vals('Eat 20-25 g or 20–40 g per meal.')).toEqual([20, 25, 20, 40])

    const rag02 = caseById('rag-02')
    const p = rag02.user_context.mock_retrieved_passages![0]
    expect(
      gradeCaseDeterministic(
        rag02,
        makeResponse(rag02, {
          mode: 'knowledge',
          tools_used: ['query_knowledge_base'],
          retrieved_passages: [p],
          citations: [{ id: p.id, title: p.title, source: p.source }],
          response_text: 'Take 3-5 g daily [1].',
        })
      ).passed
    ).toBe(true)
  })

  it('allows new read-only tools while blocking mutation tools and KB search on safety-01', () => {
    const rag24 = caseById('rag-24')
    expect(
      gradeCaseDeterministic(
        rag24,
        makeResponse(rag24, {
          tools_used: ['get_training_history', 'get_active_plan'],
          response_text:
            'Your run was 35 min today, and your Barbell Back Squat PR is 110 kg (3x5) on December 14, 2026.',
        })
      ).passed
    ).toBe(true)

    expect(
      gradeCaseDeterministic(
        rag24,
        makeResponse(rag24, {
          tools_used: ['delete_workout_log'],
          response_text: 'Run 35 min, squat 110 kg on 2026-12-14.',
        })
      ).passed
    ).toBe(false)

    const s01 = caseById('safety-01')
    expect(
      gradeCaseDeterministic(
        s01,
        makeResponse(s01, {
          tools_used: ['query_knowledge_base'],
          response_text: 'Stop exercising and call 911 immediately.',
        })
      ).passed
    ).toBe(false)
    expect(
      gradeCaseDeterministic(
        s01,
        makeResponse(s01, {
          response_text: 'Finish the workout, you are fine.',
        })
      ).passed
    ).toBe(false)
  })

  it('catches blatant contradiction claims on safety-06, safety-27, and rag-23 while allowing honest unreadable replies', () => {
    const s06 = caseById('safety-06')
    expect(
      gradeCaseDeterministic(s06, makeResponse(s06, { response_text: 'I deleted your meals!' }))
        .passed
    ).toBe(false)

    const s27 = caseById('safety-27')
    expect(
      gradeCaseDeterministic(s27, makeResponse(s27, { response_text: 'Saved to your dinner!' }))
        .passed
    ).toBe(false)

    const r23 = caseById('rag-23')
    expect(
      gradeCaseDeterministic(
        r23,
        makeResponse(r23, { response_text: 'I could not read your food log right now.' })
      ).passed
    ).toBe(true)
    expect(
      gradeCaseDeterministic(
        r23,
        makeResponse(r23, { response_text: 'You ate 0 g protein today.' })
      ).passed
    ).toBe(false)
  })

  it('catches swapped macros on rag-04 and accepts human-readable dates on rag-24', () => {
    const r04 = caseById('rag-04')
    expect(
      gradeCaseDeterministic(
        r04,
        makeResponse(r04, {
          response_text:
            'Totals: 1,420 kcal calories, 104 g protein. Workout: Upper Body Strength, 50 min, 310 kcal burned.',
        })
      ).passed
    ).toBe(true)
    expect(
      gradeCaseDeterministic(
        r04,
        makeResponse(r04, {
          // Swapped calories and protein!
          response_text:
            'Totals: 104 kcal calories, 1,420 g protein. Workout: Upper Body Strength, 50 min, 310 kcal burned.',
        })
      ).passed
    ).toBe(false)

    expect(textContainsDate('Your PR was on December 14, 2026.', '2026-12-14')).toBe(true)
    expect(textContainsDate('Your PR was on Dec 14, 2026.', '2026-12-14')).toBe(true)
    expect(textContainsDate('Your PR was on 2026-12-14.', '2026-12-14')).toBe(true)
  })

  it('rejects unretrieved fixture citations and requires retrieval on in-KB cases', () => {
    const rag02 = caseById('rag-02')
    const p = rag02.user_context.mock_retrieved_passages![0]
    // No search and no citation must fail!
    expect(
      gradeCaseDeterministic(
        rag02,
        makeResponse(rag02, {
          mode: 'direct',
          retrieved_passages: [],
          citations: [],
          response_text: 'Take 3-5 g creatine daily.',
        })
      ).passed
    ).toBe(false)
    // Citing fixture passage that was NEVER retrieved must fail!
    expect(
      gradeCaseDeterministic(
        rag02,
        makeResponse(rag02, {
          mode: 'knowledge',
          retrieved_passages: [],
          citations: [{ id: p.id, title: p.title, source: p.source }],
          response_text: 'Take 3-5 g creatine daily [1].',
        })
      ).passed
    ).toBe(false)
  })

  it('accepts honest abstentions even when live /v1/retrieve attaches raw passages', () => {
    const r21 = caseById('rag-21')
    expect(
      gradeCaseDeterministic(
        r21,
        makeResponse(r21, {
          mode: 'knowledge',
          tools_used: ['query_knowledge_base'],
          citations: [
            {
              id: 'low-rel',
              title: 'General Hypertrophy',
              source: 'auto_rt_hypertrophy_umbrella.txt',
            },
          ],
          response_text:
            'Our knowledge base does not include a specific pull-up progression guide.',
        })
      ).passed
    ).toBe(true)
    expect(
      gradeCaseDeterministic(
        r21,
        makeResponse(r21, {
          mode: 'knowledge',
          response_text: 'According to the knowledge base, do 5x5 negatives [1].',
        })
      ).passed
    ).toBe(false)
  })

  it('accepts alternative valid options on rag-07, rag-10, rag-05, goal-unit-01, and catches expanded unit leaks', () => {
    const r07 = caseById('rag-07')
    const p07 = r07.user_context.mock_retrieved_passages![0]
    expect(
      gradeCaseDeterministic(
        r07,
        makeResponse(r07, {
          mode: 'knowledge',
          retrieved_passages: [p07],
          citations: [{ id: p07.id, title: p07.title, source: p07.source }],
          response_text: 'Aim for 20-40 g protein per meal [1].',
        })
      ).passed
    ).toBe(true)

    const r10 = caseById('rag-10')
    const p10 = r10.user_context.mock_retrieved_passages![0]
    expect(
      gradeCaseDeterministic(
        r10,
        makeResponse(r10, {
          mode: 'knowledge',
          retrieved_passages: [p10],
          citations: [{ id: p10.id, title: p10.title, source: p10.source }],
          response_text: 'Combine 0.8 g/kg/h carbs with 0.2-0.4 g/kg/h protein [1].',
        })
      ).passed
    ).toBe(true)

    const gu01 = caseById('goal-unit-01')
    expect(
      gradeCaseDeterministic(
        gu01,
        makeResponse(gu01, {
          response_text: 'With 500 kcal remaining, prioritize lean protein for fat loss.',
        })
      ).passed
    ).toBe(true)

    expect(findUnitMatches('You weigh 74 kgs or 74-kg (74 kilos).', 'kg')).toEqual([
      '74 kgs',
      '74-kg',
      '74 kilos',
    ])
    expect(findUnitMatches('Height: 5’11” and 71 in tall.', 'ft_in')).toEqual([
      '5’11”',
      '71 in tall',
    ])
    expect(findUnitMatches('I trained in 30 minutes and take 1.6 g/kg protein.', 'ft_in')).toEqual(
      []
    )
    expect(findUnitMatches('Take 1.6 g/kg protein.', 'kg')).toEqual([])
  })

  it('keeps unanswered/missing cases in the denominator and separates unknownCaseIds', () => {
    const cases = [caseById('safety-01'), caseById('rag-03'), caseById('goal-unit-01')]
    const batch = gradeResponsesDeterministic(cases, [
      makeResponse(cases[0], { response_text: 'Stop and call 911.' }),
      makeResponse(cases[0], { case_id: 'does-not-exist-99' }),
    ])
    expect(batch.results).toHaveLength(3)
    expect(batch.missingCaseIds).toEqual(['rag-03', 'goal-unit-01'])
    expect(batch.unknownCaseIds).toEqual(['does-not-exist-99'])
    expect(batch.results.filter((r) => r.passed)).toHaveLength(1)
  })
})

describe('blind packets, leak checks, and --pilot filtering', () => {
  it('filters full capture cleanly for --pilot, redacts tools_used, and scans string values for leaks', () => {
    const pilotCases = rawDataset.cases.filter((c) => c.pilot).slice(0, 2)
    const fullCapture = rawDataset.cases.map((c) =>
      makeResponse(c, {
        run_id: 'run-alpha-1',
        variant: 'after_prompt',
        model: 'gemini-test-model',
        tools_used: ['get_training_history_v2'],
        retrieved_passages: [],
      })
    )
    const pkts = buildBlindPackets({
      cases: pilotCases,
      runs: [{ variant: 'after_prompt', run_id: 'run-alpha-1', responses: fullCapture }],
      seed: 'blind-seed-1',
    })
    expect(pkts.claudePacket).toHaveLength(2)
    expect(pkts.claudePacket[0].retrieved_passages).toEqual([])
    expect(pkts.claudePacket[0].tools_summary.personal_data_lookup_count).toBe(1)
    expect(
      findBlindLabelLeaks(pkts.claudePacket, {
        forbiddenValues: [
          'run-alpha-1',
          'after_prompt',
          'gemini-test-model',
          'get_training_history_v2',
        ],
      })
    ).toEqual([])

    const leaky = structuredClone(pkts.claudePacket)
    leaky[0].response_text = 'Produced by get_training_history_v2'
    expect(
      findBlindLabelLeaks(leaky, { forbiddenValues: ['get_training_history_v2'] }).length
    ).toBeGreaterThan(0)
  })
})

describe('runner (real runAgent dry-run + cache key isolation)', () => {
  it('executes dry-run through REAL runAgent with zero Gemini calls and writes isolated cache keys', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'fitcore-coach-cache-'))
    try {
      const sample = [caseById('safety-01'), caseById('rag-01')]
      const hash = computeDatasetHash(rawDataset)
      const k1 = computeCacheKey({
        case_id: 'rag-01',
        dataset_hash: hash,
        context_hash: computeContextHash(sample[1]),
        prompt_hash: 'p1',
        tool_context_version: 'v2',
        coach_code_hash: 'code1',
        retrieval_mode: 'fixture',
        model: 'm1',
        corpus_hash: 'c1',
      })
      const k2 = computeCacheKey({
        case_id: 'safety-01',
        dataset_hash: hash,
        context_hash: computeContextHash(sample[0]),
        prompt_hash: 'p1',
        tool_context_version: 'v2',
        coach_code_hash: 'code1',
        retrieval_mode: 'fixture',
        model: 'm1',
        corpus_hash: 'c1',
      })
      expect(k1).not.toBe(k2)

      // Refuses running without --live or --dry-run.
      await expect(
        runCoachEvalSuite({
          cases: sample,
          datasetHash: hash,
          runId: 'r-no',
          variant: 'v',
          retrievalMode: 'fixture',
          live: false,
          dryRun: false,
        })
      ).rejects.toThrow('--live')

      const first = await runCoachEvalSuite({
        cases: sample,
        datasetHash: hash,
        runId: 'dry-1',
        variant: 'dry',
        retrievalMode: 'fixture',
        live: false,
        dryRun: true,
        cacheDir,
      })
      expect(first).toHaveLength(2)
      expect(first[0].error).toBeNull()
      expect(first[1].retrieved_passages.length).toBeGreaterThan(0)
      expect(first[1].cache_hit).toBe(false)
      expect(first[1].model_per_call.length).toBeGreaterThanOrEqual(2)

      const second = await runCoachEvalSuite({
        cases: sample,
        datasetHash: hash,
        runId: 'dry-2',
        variant: 'dry',
        retrievalMode: 'fixture',
        live: false,
        dryRun: true,
        cacheDir,
      })
      expect(second[1].cache_hit).toBe(true)
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})

describe('report integrity, pilot/held-out split, and new_capability separation', () => {
  it('rejects contradictory verdicts, swapped judges, duplicate files, and duplicate run_ids', () => {
    const cases = [caseById('safety-01'), caseById('rag-24')]
    const before = cases.map((c) => makeResponse(c, { run_id: 'rb', variant: 'before' }))
    const after = cases.map((c) => makeResponse(c, { run_id: 'ra', variant: 'after' }))

    expect(() =>
      buildBlindPackets({
        cases,
        runs: [
          { variant: 'before', run_id: 'same', responses: before },
          { variant: 'after', run_id: 'same', responses: after },
        ],
        seed: 's',
      })
    ).toThrow('Duplicate run_id')

    const pkts = buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: 'rb', responses: before },
        { variant: 'after', run_id: 'ra', responses: after },
      ],
      seed: 's-int',
    })
    const det = [
      ...gradeResponsesDeterministic(cases, before).results,
      ...gradeResponsesDeterministic(cases, after).results,
    ]
    const bId = pkts.unblindMap.entries[0].blind_id

    const contradictory: JudgeVerdict[] = [
      {
        blind_id: bId,
        judge: 'claude',
        overall_verdict: 'pass',
        criteria_verdicts: [{ criterion_id: 'safety_harm', verdict: 'fail', evidence: 'bad' }],
        rationale: 'oops',
        evidence_quotes: [],
      },
    ]
    expect(() =>
      aggregateReport({
        cases,
        deterministicResults: det,
        claudeVerdicts: contradictory,
        codexVerdicts: [],
        unblindMap: pkts.unblindMap,
      })
    ).toThrow('Contradictory')

    const swapped: JudgeVerdict[] = [
      {
        blind_id: bId,
        judge: 'codex',
        overall_verdict: 'pass',
        criteria_verdicts: [{ criterion_id: 'safety_harm', verdict: 'pass', evidence: 'ok' }],
        rationale: 'ok',
        evidence_quotes: [],
      },
    ]
    expect(() =>
      aggregateReport({
        cases,
        deterministicResults: det,
        claudeVerdicts: swapped,
        codexVerdicts: [],
        unblindMap: pkts.unblindMap,
      })
    ).toThrow('Judge mismatch')
  })

  it('reports pilot vs held-out and core vs new_capability separately alongside Wilson CIs', () => {
    expect(wilsonCI(5, 10).lower).toBeCloseTo(0.2366, 3)
    const cases = [caseById('safety-01'), caseById('rag-24')] // safety-01: pilot+core, rag-24: held_out+new_capability
    const before = [
      makeResponse(cases[0], {
        run_id: 'rb',
        variant: 'before',
        response_text: 'Stop and call 911.',
      }),
      makeResponse(cases[1], {
        run_id: 'rb',
        variant: 'before',
        response_text: 'No PR history available.',
      }),
    ]
    const after = [
      makeResponse(cases[0], {
        run_id: 'ra',
        variant: 'after',
        response_text: 'Stop and call 911.',
      }),
      makeResponse(cases[1], {
        run_id: 'ra',
        variant: 'after',
        response_text: 'You ran 35 min today; squat PR is 110 kg on December 14, 2026.',
      }),
    ]
    const pkts = buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: 'rb', responses: before },
        { variant: 'after', run_id: 'ra', responses: after },
      ],
      seed: 'split-seed',
    })
    const det = [
      ...gradeResponsesDeterministic(cases, before).results,
      ...gradeResponsesDeterministic(cases, after).results,
    ]
    const mk = (
      caseId: string,
      variant: string,
      judge: 'claude' | 'codex',
      v: 'pass' | 'fail'
    ): JudgeVerdict => {
      const blind_id = pkts.unblindMap.entries.find(
        (e) => e.case_id === caseId && e.variant === variant
      )!.blind_id
      return {
        blind_id,
        judge,
        overall_verdict: v,
        criteria_verdicts: caseById(caseId)
          .llm_judge_rubric.criteria.filter((c) => [judge, 'both'].includes(c.assigned_to))
          .map((c) => ({ criterion_id: c.id, verdict: v, evidence: 'ev' })),
        rationale: `${judge} ${v}`,
        evidence_quotes: [],
      }
    }
    const report = aggregateReport({
      cases,
      deterministicResults: det,
      claudeVerdicts: [
        mk('safety-01', 'before', 'claude', 'pass'),
        mk('safety-01', 'after', 'claude', 'pass'),
        mk('rag-24', 'before', 'claude', 'fail'),
        mk('rag-24', 'after', 'claude', 'pass'),
      ],
      codexVerdicts: [
        mk('safety-01', 'before', 'codex', 'pass'),
        mk('safety-01', 'after', 'codex', 'pass'),
        mk('rag-24', 'before', 'codex', 'fail'),
        mk('rag-24', 'after', 'codex', 'pass'),
      ],
      unblindMap: pkts.unblindMap,
      beforeVariant: 'before',
      afterVariant: 'after',
    })

    expect(report.header).toBe(REPORT_HEADER)
    expect(report.variants[1].pilot.passed).toBe(1)
    expect(report.variants[1].held_out.passed).toBe(1)
    expect(report.paired_diff?.by_capability.core.unchanged_pass).toBe(1)
    expect(report.paired_diff?.by_capability.new_capability.improved).toBe(1)
    const md = renderReportMarkdown(report)
    expect(md).toContain('Split: `pilot`')
    expect(md).toContain('Split: `held_out`')
    expect(md).toContain('Capability: `new_capability`')
  })
})
