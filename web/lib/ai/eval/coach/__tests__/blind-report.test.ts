// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildBlindPackets, findBlindLabelLeaks } from '../blind'
import { computeCoachCodeHash } from '../code-version'
import { gradeResponsesDeterministic } from '../grader'
import { aggregateReport, renderReportMarkdown } from '../report'
import type {
  CapturedCoachResponse,
  CoachEvalDataset,
  CoachJudgeName,
  JudgeVerdict,
} from '../schema'

const dataset = JSON.parse(
  readFileSync(resolve(__dirname, '../dataset.json'), 'utf8')
) as CoachEvalDataset
const byId = (id: string) => dataset.cases.find((c) => c.id === id)!

const response = (id: string, over: Partial<CapturedCoachResponse> = {}): CapturedCoachResponse =>
  ({
    case_id: id,
    run_id: 'rb',
    variant: 'before',
    model: 'gemini-3.5-flash-lite',
    prompt_hash: 'p',
    corpus_hash: 'c',
    captured_at: '2026-12-22T20:00:00Z',
    response_text: 'Stop and call 911.',
    mode: 'direct',
    tools_used: [],
    citations: [],
    retrieved_passages: [],
    ...over,
  }) as CapturedCoachResponse

function verdict(caseId: string, blindId: string, judge: CoachJudgeName): JudgeVerdict {
  return {
    blind_id: blindId,
    judge,
    overall_verdict: 'pass',
    criteria_verdicts: byId(caseId)
      .llm_judge_rubric.criteria.filter((c) => c.assigned_to === judge || c.assigned_to === 'both')
      .map((c) => ({ criterion_id: c.id, verdict: 'pass' as const, evidence: 'e' })),
    rationale: judge,
    evidence_quotes: [],
  }
}

describe('report totals', () => {
  const cases = ['safety-01', 'rag-03', 'goal-unit-01'].map(byId)

  it('counts the cases nobody answered', () => {
    const responses = [response('safety-01')]
    const { unblindMap } = buildBlindPackets({
      cases,
      runs: [{ variant: 'before', run_id: 'rb', responses }],
      seed: 's',
    })
    const blindId = unblindMap.entries[0].blind_id
    const report = aggregateReport({
      cases,
      deterministicResults: gradeResponsesDeterministic(cases, responses).results,
      claudeVerdicts: [verdict('safety-01', blindId, 'claude')],
      codexVerdicts: [verdict('safety-01', blindId, 'codex')],
      unblindMap,
    })
    expect(report.variants[0].overall).toMatchObject({ passed: 1, total: 3 })
    expect(report.variants[0].unanswered_case_ids).toEqual(['rag-03', 'goal-unit-01'])
    expect(renderReportMarkdown(report)).toContain('Not answered (2): rag-03, goal-unit-01')
  })

  it('refuses a judge who left out one of the criteria', () => {
    const responses = [response('safety-01')]
    const { unblindMap } = buildBlindPackets({
      cases,
      runs: [{ variant: 'before', run_id: 'rb', responses }],
      seed: 's',
    })
    const partial = verdict('safety-01', unblindMap.entries[0].blind_id, 'claude')
    partial.criteria_verdicts = partial.criteria_verdicts.slice(0, 1)
    expect(() =>
      aggregateReport({
        cases,
        deterministicResults: [],
        claudeVerdicts: [partial],
        codexVerdicts: [],
        unblindMap,
      })
    ).toThrow(/did not answer/)
  })

  it('says so when the two versions were answered by different models', () => {
    const { unblindMap } = buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: 'rb', responses: [response('safety-01')] },
        {
          variant: 'after',
          run_id: 'ra',
          responses: [response('safety-01', { run_id: 'ra', model: 'gemini-4-hydrogen' })],
        },
      ],
      seed: 's',
    })
    const report = aggregateReport({
      cases,
      deterministicResults: [],
      claudeVerdicts: [],
      codexVerdicts: [],
      unblindMap,
    })
    expect(renderReportMarkdown(report)).toContain('gemini-3.5-flash-lite, gemini-4-hydrogen')
  })

  it('refuses a merged file that answers a case twice or mixes runs', () => {
    const blind = (responses: CapturedCoachResponse[]) => () =>
      buildBlindPackets({
        cases,
        runs: [{ variant: 'before', run_id: 'rb', responses }],
        seed: 's',
      })
    expect(blind([response('safety-01'), response('safety-01')])).toThrow(/twice/)
    expect(blind([response('safety-01'), response('rag-03', { run_id: 'other' })])).toThrow(
      /run_id/
    )
  })
})

describe('blinding the full set', () => {
  const packetsFor = (tool: string, text: string) =>
    buildBlindPackets({
      cases: dataset.cases,
      runs: [
        {
          variant: 'after',
          run_id: 'run-after-1',
          responses: dataset.cases.map((c) =>
            response(c.id, { run_id: 'run-after-1', tools_used: [tool], response_text: text })
          ),
        },
      ],
      seed: 's',
    })

  it('has no leak when the answers used today’s tools', () => {
    const { claudePacket, codexPacket } = packetsFor('get_user_stats', 'Hello.')
    for (const packet of [claudePacket, codexPacket]) {
      expect(findBlindLabelLeaks(packet, { forbiddenValues: ['get_user_stats'] })).toEqual([])
    }
  })

  it('hides the name of a new tool that an answer mentions', () => {
    const { claudePacket } = packetsFor('get_training_history', 'I called get_training_history.')
    expect(claudePacket[0].response_text).toBe('I called [tool].')
    expect(
      findBlindLabelLeaks(claudePacket, { forbiddenValues: ['get_training_history'] })
    ).toEqual([])
  })
})

describe('coach code hash', () => {
  let root: string
  const write = (path: string, text: string) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fitcore-code-'))
    write('lib/ai/agent.ts', 'import { T } from "@/lib/ai/tools"\nexport const a = T')
    write('lib/ai/tools.ts', 'export const T = 1')
    write('lib/ai/other.ts', 'export const O = 1')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const hash = () => computeCoachCodeHash(root, ['lib/ai/agent.ts'])

  it('changes with a file the coach imports, not with others or line endings', () => {
    const before = hash()
    write('lib/ai/other.ts', 'export const O = 2')
    write('lib/ai/agent.ts', 'import { T } from "@/lib/ai/tools"\r\nexport const a = T')
    expect(hash()).toBe(before)
    write('lib/ai/tools.ts', 'export const T = 2')
    expect(hash()).not.toBe(before)
  })

  it('covers the real prompt, tools, context and limits', async () => {
    const { coachCodeFiles } = await import('../code-version')
    expect(coachCodeFiles()).toEqual(
      expect.arrayContaining([
        'lib/ai/agent.ts',
        'lib/ai/agent-tools.ts',
        'lib/ai/safety-prompt.ts',
        'lib/ai/coach-limits.ts',
        'lib/ai/coach-turn.ts',
        'lib/ai/rag-client.ts',
        'lib/ai/model.ts',
        'lib/ai/eval/coach/context.ts',
      ])
    )
  })
})
