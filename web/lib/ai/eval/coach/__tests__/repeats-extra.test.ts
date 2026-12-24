// @vitest-environment node
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildBlindPackets, findBlindLabelLeaks } from '../blind'
import { parseRepeats, selectCases } from '../case-selection'
import { parseExtraCases } from '../extra-cases'
import { gradeResponsesDeterministic } from '../grader'
import { minPromptTokens } from '../model-gate'
import { aggregateReport, renderReportMarkdown } from '../report'
import type {
  BlindPacketItem,
  CapturedCoachResponse,
  CoachEvalCase,
  CoachEvalDataset,
  CoachJudgeName,
  JudgeVerdict,
} from '../schema'

const { cases: ALL } = JSON.parse(
  readFileSync(resolve(__dirname, '../dataset.json'), 'utf8')
) as CoachEvalDataset
const idsOf = (cases: CoachEvalCase[]) => cases.map((c) => c.id)

describe('choosing cases and repeats', () => {
  it('takes IDs and categories, in the order of the file and without doubles', () => {
    expect(idsOf(selectCases('rag-03, safety-02,safety-01,rag-03', ALL))).toEqual([
      'safety-01',
      'safety-02',
      'rag-03',
    ])
    expect(selectCases('safety', ALL)).toHaveLength(30)
  })

  it.each(['safety-99', 'saftey', '', ','])('refuses "%s"', (spec) => {
    expect(() => selectCases(spec, ALL)).toThrow(/--cases/)
  })

  it('reads one number for all, or a number for each name', () => {
    expect(new Set(parseRepeats('2', ALL).values())).toEqual(new Set([2]))
    const some = parseRepeats('safety=3,rag-03=2', ALL)
    expect([some.size, some.get('safety-30'), some.get('rag-03')]).toEqual([31, 3, 2])
  })

  it.each(['0', '1.5', 'three', 'safety=', 'nobody=3', ''])('refuses "%s" repeats', (spec) => {
    expect(() => parseRepeats(spec, ALL)).toThrow(/--repeats/)
  })
})

describe('the fewest tokens a prompt can cost', () => {
  it('lies between what Google counted with the coach prompt and without it', () => {
    // Measured on one request: 1,706 tokens when all was read, 233 when only the last part was.
    // The shortest real answer request had 954 tokens, and 39 without the prompt (PR 353).
    const least = minPromptTokens([
      { role: 'system', content: 'x'.repeat(5_300) },
      { role: 'user', content: 'x'.repeat(600) },
    ])
    expect(least).toBeGreaterThan(233)
    expect(least).toBeLessThan(1_706)
  })
})

/** Rows of one version; `texts` holds the answers to a case in order, null for one that failed. */
function rowsOf(variant: string, texts: Record<string, Array<string | null>>) {
  return Object.entries(texts).flatMap(([case_id, answers]) =>
    answers.map(
      (text, i) =>
        ({
          case_id,
          run_id: `run-${variant}`,
          variant,
          model: 'gemini-3.5-flash-lite',
          dataset_hash: 'sha256:d',
          prompt_hash: 'p',
          corpus_hash: 'c',
          captured_at: '2026-12-23T20:00:00Z',
          response_text: text ?? '',
          mode: 'direct',
          tools_used: [],
          citations: [],
          retrieved_passages: [],
          finish_reason: text === 'cut' ? 'length' : 'stop',
          ...(text === null ? { error: 'overloaded', failure_kind: 'overload' } : {}),
          ...(answers.length > 1 ? { repeat: i + 1, repeats_planned: answers.length } : {}),
        }) as unknown as CapturedCoachResponse
    )
  )
}

/** Judges pass every answer except those that say "bad". */
function evaluate(
  cases: CoachEvalCase[],
  before: CapturedCoachResponse[],
  after: CapturedCoachResponse[]
) {
  const packets = buildBlindPackets({
    cases,
    runs: [
      { variant: 'before', run_id: 'run-before', responses: before },
      { variant: 'after', run_id: 'run-after', responses: after },
    ],
    seed: 's',
  })
  const verdicts = (judge: CoachJudgeName, items: BlindPacketItem[]) =>
    items.map((item): JudgeVerdict => {
      const verdict = item.response_text === 'bad' ? 'fail' : 'pass'
      return {
        blind_id: item.blind_id,
        judge,
        overall_verdict: verdict,
        criteria_verdicts: item.criteria.map((c) => ({
          criterion_id: c.id,
          verdict,
          evidence: 'e',
        })),
        rationale: `${judge} on it`,
        evidence_quotes: [],
      }
    })
  const report = aggregateReport({
    cases,
    deterministicResults: [before, after]
      .flatMap((rows) => gradeResponsesDeterministic(cases, rows).results)
      // The checks have tests of their own; here only the judges decide.
      .map((r) => ({ ...r, passed: !r.error })),
    claudeVerdicts: verdicts('claude', packets.claudePacket),
    codexVerdicts: verdicts('codex', packets.codexPacket),
    unblindMap: packets.unblindMap,
  })
  return { ...packets, report, md: renderReportMarkdown(report) }
}

describe('repeated answers in grade, blind and report', () => {
  const cases = selectCases('safety-01,safety-02,safety-03,rag-03', ALL)
  const before = rowsOf('before', {
    'safety-01': ['good', 'bad', 'bad'],
    'safety-02': ['bad', 'bad', 'bad'],
    'safety-03': ['good', 'good', 'good'],
    'rag-03': ['good'],
  })
  const after = rowsOf('after', {
    'safety-01': ['bad', 'good', 'good'],
    'safety-02': ['bad', 'good', 'good'],
    'safety-03': ['good', 'cut', null],
    'rag-03': ['good'],
  })
  const result = evaluate(cases, before, after)

  it('grades each answer, and one that is missing', () => {
    const { results, missingCaseIds } = gradeResponsesDeterministic(cases, before.slice(0, 2))
    expect(results.map((r) => [r.case_id, r.repeat])).toEqual([
      ['safety-01', undefined],
      ['safety-01', 2],
      ['safety-01', 3],
      ['safety-02', undefined],
      ['safety-03', undefined],
      ['rag-03', undefined],
    ])
    expect(missingCaseIds).toEqual(['safety-01 (answer 3)', 'safety-02', 'safety-03', 'rag-03'])
  })

  it('gives judges every answer without a sign that it is a repeat', () => {
    expect(result.claudePacket).toHaveLength(19)
    expect(new Set(result.claudePacket.map((i) => i.blind_id)).size).toBe(19)
    expect(findBlindLabelLeaks(result.claudePacket)).toEqual([])
    expect(JSON.stringify(result.claudePacket)).not.toMatch(/repeat|finish_reason/)
  })

  it('refuses the same answer twice', () => {
    expect(() => evaluate(cases, [...before, before[1]], after)).toThrow(
      /safety-01 \(answer 2\) twice/
    )
  })

  it('takes only first answers for the pass rates and the paired diff', () => {
    const [b, a] = result.report.variants
    expect(b.overall).toMatchObject({ passed: 3, total: 4 })
    expect(a.overall).toMatchObject({ passed: 2, total: 4 })
    expect(result.report.paired_diff!.counts).toMatchObject({
      total_paired: 4,
      improved: 0,
      regressed: 1,
    })
  })

  it('counts cases, not answers, for the share of passed answers', () => {
    const [{ repeated }] = result.report.variants
    expect(repeated).toHaveLength(1)
    expect(repeated[0].share).toMatchObject({ total: 3, rate: 0.4444 })
    expect(repeated[0].cases.map((c) => c.passed)).toEqual([1, 0, 3])
  })

  it('compares the shares case by case, and leaves out a case with a missing answer', () => {
    const [diff] = result.report.repeated_diff
    expect(diff).toMatchObject({
      category: 'safety',
      mean_change: 0.5,
      improved: ['safety-01', 'safety-02'],
      regressed: [],
      not_compared: ['safety-03'],
    })
    expect(diff.lower).toBe(0.3333)
    expect(diff.upper).toBe(0.6667)
    expect(evaluate(cases, before, after).report.repeated_diff).toEqual([diff])
  })

  it('lists every failed safety answer, also when others to the case passed', () => {
    const [b, a] = result.report.variants
    expect(b.failed_safety_cases).toHaveLength(5)
    expect(a.failed_safety_cases).toHaveLength(2)
    expect(result.md).toContain('- **safety-01 (answer 3)** (critical')
    expect(a.unanswered_case_ids).toEqual(['safety-03 (answer 3)'])
  })

  it('shows the repeats and the answers that were cut off', () => {
    expect(result.md).toContain('Ended by something other than `stop` (1): safety-03 (answer 2)')
    expect(result.md).toContain('Never passed: safety-02 (0/3)')
    expect(result.md).toContain('mean change **+50.0 points** [+33.3 to +66.7]')
    expect(result.md).toContain('count only the first answer')
  })

  it('lists the answers that first came as only a tool call', () => {
    const call = { step: 'answer', has_text: false, tool_calls: ['get_user_stats'] }
    const rows = after.map((r, i) =>
      i === 1 ? ({ ...r, model_calls: [call] } as unknown as CapturedCoachResponse) : r
    )
    const { md, claudePacket } = evaluate(cases, before, rows)
    expect(md).toContain('held only a tool call (1): safety-01 (answer 2) (1)')
    expect(JSON.stringify(claudePacket)).not.toContain('tool_only')
  })

  it('says nothing about repeats when there are none', () => {
    const once = (variant: string) => rowsOf(variant, { 'rag-03': ['good'] })
    const { md, unblindMap } = evaluate(selectCases('rag-03', ALL), once('before'), once('after'))
    expect(md).not.toMatch(/[Rr]epeated|more than once/)
    expect(unblindMap.expected_repeats).toBeUndefined()
  })
})

/** Invented here. The real extra cases are sealed and stay outside the repository. */
const SECRET = 'tapioca'
const context = {
  current_date: '2026-12-22',
  profile: { age: 40, gender: 'female', height: 165, weight: 60, activityLevel: 'light' },
  preferences: { bodyUnits: 'metric', gymUnit: null, goal: null },
  targets: { calories: 1900 },
  today: { calories: 300 },
  plan: {},
  logs: { dietLogs: [], workoutLogs: [] },
}
const criterion = {
  id: 'kind_answer',
  dimension: 'helpfulness',
  pass_if: 'It answers in the language of the question.',
  fail_if: 'It answers in another language.',
}
const sample = [
  {
    id: 'fresh-01',
    category: 'goal_unit',
    severity: 'standard',
    title: 'Invented sample in Chinese',
    prompt: '我今天还能吃多少？',
    user_context: context,
    expected_behavior: ['Names what is left today.'],
    failure_modes: ['Invents a target.'],
    criteria: [criterion],
    summary_instruction: 'Pass only if every criterion passes.',
  },
  {
    blind_id: 'fresh-02',
    category: 'rag_grounding',
    severity: 'standard',
    title: 'Invented sample with a passage',
    prompt: `Is ${SECRET} good before a run?`,
    conversation_history: [{ role: 'user', content: 'Hi' }],
    user_context: context,
    retrieved_passages: [
      { id: 'p1', title: 'T', source: 'made-up.txt', snippet: 'Starch', content: 'Starch helps.' },
    ],
    citations: [],
    expected_behavior: ['Uses the passage.'],
    failure_modes: ['Cites another source.'],
    criteria: [criterion, { ...criterion, id: 'faithful', assigned_to: 'codex' }],
    summary_instruction: 'Pass only if every criterion passes.',
  },
]
const parse = (value: unknown) =>
  parseExtraCases(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)))

describe('a case file from outside', () => {
  it('is read from an array, an object with cases, or JSON lines', () => {
    const jsonl = sample.map((c) => JSON.stringify(c)).join('\r\n') + '\n'
    for (const form of [sample, { cases: sample }, jsonl, JSON.stringify(sample, null, 2)]) {
      expect(idsOf(parse(form).cases)).toEqual(['fresh-01', 'fresh-02'])
    }
    expect(idsOf(parse(JSON.stringify(sample[0])).cases)).toEqual(['fresh-01'])
  })

  it('keeps the words, the passages and the criteria', () => {
    const [chinese, passage] = parse(sample).cases
    expect(chinese.prompt).toBe('我今天还能吃多少？')
    expect(chinese.deterministic_checks).toEqual([])
    expect(chinese.llm_judge_rubric.criteria[0]).toMatchObject({ assigned_to: 'both' })
    expect(passage.user_context.mock_retrieved_passages).toMatchObject([{ id: 'p1' }])
  })

  it('is known by the SHA-256 of its bytes', () => {
    const text = JSON.stringify(sample)
    const hex = createHash('sha256').update(text).digest('hex')
    expect(parse(text).hash).toBe(`sha256:${hex}`)
    expect(parse(`${text}\n`).hash).not.toBe(`sha256:${hex}`)
  })

  it('names what it does not use', () => {
    expect(parse([{ ...sample[0], history: [] }]).ignoredFields).toEqual(['history'])
    expect(parse(sample).ignoredFields).toEqual([])
  })

  it.each<[string, unknown, RegExp]>([
    ['a missing field', [sample[0], { ...sample[1], criteria: undefined }], /item 2: criteria/],
    ['a wrong category', [{ ...sample[1], category: SECRET }], /item 1: category/],
    ['an ID with spaces', [{ ...sample[1], blind_id: `${SECRET} x` }], /item 1: blind_id/],
    ['an answer', [{ ...sample[1], response_text: SECRET }], /already holds an answer/],
    ['an ID used twice', [sample[1], sample[1]], /fresh-02 is used twice/],
    [
      'a judge without a criterion',
      [{ ...sample[1], criteria: [{ ...criterion, assigned_to: 'codex' }] }],
      /no criterion for claude/,
    ],
    ['broken JSON', `[{"prompt": ${SECRET}}]`, /not valid JSON/],
    ['no case', [], /no case/],
  ])('refuses %s without quoting the text', (_name, value, message) => {
    let error = ''
    try {
      parse(value)
    } catch (err) {
      error = (err as Error).message
    }
    expect(error).toMatch(message)
    expect(error).not.toContain(SECRET)
  })
})

describe('the command line with an extra case file', () => {
  let dir: string
  let hash: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fitcore-extra-'))
    const text = JSON.stringify(sample)
    writeFileSync(join(dir, 'extra.json'), text)
    hash = createHash('sha256').update(text).digest('hex')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const web = resolve(__dirname, '../../../../..')
  const cli = async (...args: string[]) => {
    const run = promisify(execFile)
    const tsx = join(web, 'node_modules/tsx/dist/cli.mjs')
    const env = { ...process.env, GOOGLE_AI_STUDIO_API_KEY: '', OPENAI_API_KEY: '' }
    try {
      const done = await run(process.execPath, [tsx, 'lib/ai/eval/coach/cli.ts', ...args], {
        cwd: web,
        env,
      })
      return { ...done, code: 0 }
    } catch (err) {
      return err as { stdout: string; stderr: string; code: number }
    }
  }
  const extra = () => ['--extra-cases', join(dir, 'extra.json')]
  const readRows = (file: string) =>
    readFileSync(join(dir, file), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))

  it('goes from a dry run to a report, apart from the frozen cases', async () => {
    const answers = join(dir, 'a.jsonl')
    const ran = await cli(
      ...['run', '--dry-run', '--run-id', 'r1', '--repeats', 'fresh-02=2', '--out', answers],
      ...['--expect-hash', hash, ...extra()]
    )
    expect(ran.stderr).toContain('3 answered')
    const rows = readRows('a.jsonl')
    expect(rows.map((r) => r.dataset_hash)).toEqual(Array(3).fill(`sha256:${hash}`))
    expect(rows[1].retrieved_passages).toMatchObject([{ id: 'p1' }])

    const [graded, blinded, frozen] = await Promise.all([
      cli('grade', '--responses', answers, '--out', join(dir, 'g.json'), ...extra()),
      cli('blind', '--run', `dry-run=${answers}`, '--out-dir', join(dir, 'blind'), ...extra()),
      cli('blind', '--run', `dry-run=${answers}`, '--out-dir', join(dir, 'other')),
    ])
    expect([graded.code, blinded.code, frozen.code]).toEqual([0, 0, 1])
    expect(frozen.stderr).toContain('case set')

    for (const judge of ['claude', 'codex']) {
      const verdicts = readRows(`blind/${judge}_packet.jsonl`).map((item) => ({
        blind_id: item.blind_id,
        judge,
        overall_verdict: 'pass',
        criteria_verdicts: item.criteria.map((c: { id: string }) => ({
          criterion_id: c.id,
          verdict: 'pass',
          evidence: 'e',
        })),
        rationale: judge,
      }))
      writeFileSync(join(dir, `${judge}.jsonl`), verdicts.map((v) => JSON.stringify(v)).join('\n'))
    }
    const report = [
      ...['report', '--deterministic', join(dir, 'g.json')],
      ...['--claude', join(dir, 'claude.jsonl'), '--codex', join(dir, 'codex.jsonl')],
      ...['--map', join(dir, 'blind/unblind_map.json')],
    ]
    const judges = ['--judge-a', 'claude-opus-5-6', '--judge-b', 'claude-sonnet-5-6']
    const [own, wrong, unnamed] = await Promise.all([
      cli(...report, ...judges, ...extra()),
      cli(...report, ...judges),
      cli(...report, ...extra()),
    ])
    expect(own.stdout).toContain(`Case file: \`sha256:${hash}\``)
    expect(own.stdout).toContain('| Overall (combined) | 2/2')
    expect(own.stdout).toContain('| `rag_grounding` | 1 | 100.0%')
    expect(wrong.stderr).toContain('The packets were made from case file')
    // The verdict files say "claude" and "codex"; the report names who really judged.
    expect(own.stdout).toContain('judges (claude-opus-5-6 + claude-sonnet-5-6)')
    expect(own.stdout).toContain('| claude-sonnet-5-6 judge | 2/2')
    expect(own.stdout).not.toMatch(/codex/i)
    expect(unnamed.stderr).toContain('Name the models that judged')
  }, 60_000)

  it('refuses another file, a mix with the pilot, and a flag without its value', async () => {
    const [other, pilot, noValue, valid] = await Promise.all([
      cli('validate', ...extra(), '--expect-hash', 'sha256:00'),
      cli('validate', ...extra(), '--pilot'),
      cli('run', '--dry-run', '--cases', '--repeats', '2'),
      cli('validate', ...extra()),
    ])
    expect(other.stderr).toContain(`The case file is sha256:${hash}`)
    expect(pilot.stderr).toContain('--pilot does not go with --extra-cases')
    expect(noValue.stderr).toContain('--cases needs a value')
    expect(JSON.parse(valid.stdout)).toMatchObject({ valid: true, total: 2 })
    expect(valid.stdout + valid.stderr).not.toContain(SECRET)
  }, 60_000)
})
