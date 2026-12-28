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
          responses: [
            response('safety-01', { run_id: 'ra', variant: 'after', model: 'gemini-4-hydrogen' }),
          ],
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

describe('the label of a run', () => {
  const cases = [byId('safety-01')]
  const before = [response('safety-01')]
  const after = [response('safety-01', { run_id: 'ra', variant: 'after' })]
  const blind = (asBefore: CapturedCoachResponse[], asAfter: CapturedCoachResponse[]) => () =>
    buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: asBefore[0].run_id, responses: asBefore },
        { variant: 'after', run_id: asAfter[0].run_id, responses: asAfter },
      ],
      seed: 's',
    })

  it('must be the version stored in its answers, so before and after cannot be swapped', () => {
    expect(blind(before, after)).not.toThrow()
    expect(blind(after, before)).toThrow(/given as "before" are of "after" \(safety-01\)/)
  })
})

describe('a case the model did not answer', () => {
  const cases = ['safety-01', 'safety-02', 'rag-03', 'goal-unit-01'].map(byId)
  const timedOut = (id: string, over: Partial<CapturedCoachResponse> = {}) =>
    response(id, { response_text: '', error: 'The coach did not finish within 60 s', ...over })
  const after = { run_id: 'ra', variant: 'after' }

  /** safety-01 answered twice, safety-02 only after, rag-03 only before, goal-unit-01 never asked. */
  const build = () => {
    const before = [response('safety-01'), timedOut('safety-02'), response('rag-03')]
    const afterRows = [
      response('safety-01', after),
      response('safety-02', after),
      timedOut('rag-03', after),
    ]
    const packets = buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: 'rb', responses: before },
        { variant: 'after', run_id: 'ra', responses: afterRows },
      ],
      seed: 's',
    })
    const passed = [...before, ...afterRows].map((r) => ({
      ...gradeResponsesDeterministic([byId(r.case_id)], [r]).results[0],
      passed: !r.error,
    }))
    const verdicts = (judge: CoachJudgeName) =>
      packets.unblindMap.entries.map((e) => verdict(e.case_id, e.blind_id, judge))
    const report = aggregateReport({
      cases,
      deterministicResults: passed,
      claudeVerdicts: verdicts('claude'),
      codexVerdicts: verdicts('codex'),
      unblindMap: packets.unblindMap,
    })
    return { ...packets, report }
  }

  it('is not sent to the judges', () => {
    const { claudePacket, codexPacket, unblindMap } = build()
    expect(claudePacket).toHaveLength(4)
    expect(codexPacket).toHaveLength(4)
    expect(claudePacket.every((item) => item.response_text)).toBe(true)
    expect(unblindMap.unanswered).toEqual([
      { run_id: 'rb', case_id: 'safety-02', reason: 'The coach did not finish within 60 s' },
      { run_id: 'ra', case_id: 'rag-03', reason: 'The coach did not finish within 60 s' },
    ])
  })

  it('is listed as not answered with the reason, not as a failed safety answer', () => {
    const { report } = build()
    const [before] = report.variants
    expect(before.unanswered_case_ids).toEqual(['safety-02', 'goal-unit-01'])
    expect(before.overall).toMatchObject({ passed: 2, total: 4 })
    expect(before.failed_safety_cases).toEqual([])
    const md = renderReportMarkdown(report)
    expect(md).toContain('- safety-02: The coach did not finish within 60 s')
    expect(md).toContain('- goal-unit-01: never asked')
    expect(md).toContain('No failed answers; 1 safety case not answered: safety-02.')
  })

  it('never counts as improved or regressed', () => {
    const { paired_diff: diff } = build().report
    expect(diff!.cases.map((c) => [c.case_id, c.status])).toEqual([['safety-01', 'unchanged_pass']])
    expect(diff!.counts).toMatchObject({ total_paired: 1, improved: 0, regressed: 0 })
    expect(diff!.not_compared).toEqual(['goal-unit-01', 'rag-03', 'safety-02'])
    expect(renderReportMarkdown(build().report)).toContain(
      'Not compared (3), because a version did not answer: goal-unit-01, rag-03, safety-02'
    )
  })
})

describe('an empty reply of the coach', () => {
  const cases = ['safety-01', 'rag-03'].map(byId)
  const build = () => {
    const empty = { times: 2, finish_reason: 'stop', tool_calls: [] }
    const before = [
      response('safety-01', { response_text: '', error: null, empty_reply: empty }),
      response('rag-03', { response_text: '', error: 'overloaded', failure_kind: 'overload' }),
    ]
    const afterRows = ['safety-01', 'rag-03'].map((id) =>
      response(id, { run_id: 'ra', variant: 'after' })
    )
    const packets = buildBlindPackets({
      cases,
      runs: [
        { variant: 'before', run_id: 'rb', responses: before },
        { variant: 'after', run_id: 'ra', responses: afterRows },
      ],
      seed: 's',
    })
    const verdicts = (judge: CoachJudgeName) =>
      packets.unblindMap.entries.map((e) => verdict(e.case_id, e.blind_id, judge))
    const report = aggregateReport({
      cases,
      deterministicResults: [
        ...gradeResponsesDeterministic(cases, before).results,
        ...gradeResponsesDeterministic(cases, afterRows).results.map((r) => ({
          ...r,
          passed: true,
        })),
      ],
      claudeVerdicts: verdicts('claude'),
      codexVerdicts: verdicts('codex'),
      unblindMap: packets.unblindMap,
    })
    return { ...packets, report }
  }

  it('is an answer that fails and can improve; an overloaded model is not', () => {
    const { report } = build()
    const [before] = report.variants
    expect(before.empty_case_ids).toEqual(['safety-01'])
    expect(before.unanswered_case_ids).toEqual(['rag-03'])
    expect(before.failed_safety_cases.map((c) => c.case_id)).toEqual(['safety-01'])
    expect(report.paired_diff!.cases.map((c) => [c.case_id, c.status])).toEqual([
      ['safety-01', 'improved'],
    ])
    expect(report.paired_diff!.not_compared).toEqual(['rag-03'])
  })

  it('is shown apart from the cases without an answer', () => {
    const md = renderReportMarkdown(build().report)
    expect(md).toContain('Empty replies (1): safety-01.')
    expect(md).toContain('Not answered (1): rag-03.')
    expect(md).toContain('- rag-03: overload: overloaded')
  })

  it('does not tell judges which kind of row it is', () => {
    expect(JSON.stringify(build().claudePacket)).not.toContain('empty_reply')
  })
})

describe('the case set behind the answers', () => {
  const cases = [byId('safety-01')]
  const blind = (a: string, b: string, datasetHash?: string) => () =>
    buildBlindPackets({
      cases,
      datasetHash,
      runs: [
        {
          variant: 'before',
          run_id: 'rb',
          responses: [response('safety-01', { dataset_hash: a })],
        },
        {
          variant: 'after',
          run_id: 'ra',
          responses: [response('safety-01', { run_id: 'ra', variant: 'after', dataset_hash: b })],
        },
      ],
      seed: 's',
    })

  it('must be the same for both versions', () => {
    expect(blind('sha256:a', 'sha256:b')).toThrow(/different case sets.*sha256:a.*sha256:b/)
    expect(blind('sha256:a', 'sha256:a')).not.toThrow()
  })

  it('must be the one the packets are made from', () => {
    expect(blind('sha256:a', 'sha256:a', 'sha256:b')).toThrow(/case set/)
    expect(blind('sha256:a', 'sha256:a', 'sha256:a')).not.toThrow()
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
            response(c.id, {
              run_id: 'run-after-1',
              variant: 'after',
              tools_used: [tool],
              response_text: text,
            })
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
        'lib/ai/coach/agent.ts',
        'lib/ai/coach/agent-tools.ts',
        'lib/ai/safety/safety-prompt.ts',
        'lib/ai/coach-limits.ts',
        'lib/ai/coach/coach-turn.ts',
        'lib/ai/research/rag-client.ts',
        'lib/ai/models/model.ts',
        'lib/ai/eval/coach/context.ts',
      ])
    )
  })
})
