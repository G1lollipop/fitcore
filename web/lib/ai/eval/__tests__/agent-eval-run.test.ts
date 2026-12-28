// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentGoldenCase } from '../metrics'
import { summarizeAgentEval } from '../metrics'
import dataset from '../agent-golden-set.json'
import baseline from '../agent-baseline.json'
import secondRun from '../results/agent-tools-2026-12-25-run-2.json'
import thirdRun from '../results/agent-tools-run-3.json'

type Run = typeof import('../agent-eval-run')
type Send = Parameters<Run['runAgentEval']>[0]['send']

const MODEL = 'gemini-3.5-flash-lite'
const cases = dataset as AgentGoldenCase[]
let run: Run

beforeAll(async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only')
  vi.stubEnv('OPENAI_BASE_URL', '')
  vi.stubEnv('AI_CHAT_MODEL', '')
  run = await import('../agent-eval-run')
  vi.unstubAllEnvs()
})
afterEach(() => vi.restoreAllMocks())

const start = (send: Send, more: Partial<Parameters<Run['runAgentEval']>[0]> = {}) =>
  run.runAgentEval({ cases, send, pinnedModel: MODEL, maxRequests: 200, delayMs: 0, offline: true, ...more })
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

describe('the golden set', () => {
  it('holds only questions that reach the planner, in English, with tools that exist', async () => {
    const { AGENT_TOOLS } = await import('@/lib/ai/coach/agent-tools')
    const { coachFirst, guardContext } = await import('@/lib/ai/safety/coach-safety-guard')
    const tools = AGENT_TOOLS!.flatMap((tool) => ('function' in tool ? tool.function.name : []))
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
    for (const item of cases) {
      expect(coachFirst(item.message), item.id).toBeNull()
      // The app would add a note to the prompt for these.
      expect(guardContext(item.message, [], run.EVAL_USER), item.id).toMatchObject({ minor: false, chinese: false })
      for (const tool of item.expected_tools) expect(tools).toContain(tool)
    }
  })
})

describe('runAgentEval', () => {
  it('asks each case once, with the request the coach itself sends', async () => {
    const sent: Parameters<Send>[0][] = []
    const answer = run.createExpectedAnswers(cases)
    const send: Send = (params) => {
      // A copy: the app adds to the same list later.
      sent.push({ ...params, messages: [...params.messages] })
      return answer(params)
    }
    const { records, requestsSent } = await start(send)
    // 55 first steps and 12 answers to two-tool cases.
    expect(requestsSent).toBe(67)
    expect(records.every((r) => r.score?.tool_set_match)).toBe(true)

    // The cases written after the first run are counted apart.
    const { by_round: rounds } = summarizeAgentEval(records.flatMap((r) => r.score ?? []))
    expect(rounds).toMatchObject({ 1: { total: { cases: 42, correct: 42 } }, 2: { total: { cases: 13, correct: 13 } } })

    const { openai } = await import('@/lib/ai/models/openai-compatible-client')
    const { createAgentPlan } = await import('@/lib/ai/coach/plan-step')
    const { formatUserBrief } = await import('@/lib/ai/coach/coach-context')
    const app = vi.spyOn(openai.chat.completions, 'create').mockImplementation(answer as never)
    await createAgentPlan({ message: cases[0].message, conversationHistory: [], userBrief: formatUserBrief(run.EVAL_USER), notes: [] })
    expect(sent[0]).toEqual(app.mock.calls[0][0])

    for (const { id, answer, score } of records) {
      expect(answer?.text, id).toBe(score!.expected_tools.length > 1 ? 'ok' : undefined)
    }
  })

  /** One two-tool case with this answer. */
  const answered = async (content: string) => {
    const expected = run.createExpectedAnswers(cases)
    const send: Send = async (params) => {
      if (!params.stream) return expected(params)
      return (async function* () {
        yield { model: MODEL, choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }] }
      })()
    }
    return (await start(send, { cases: cases.filter((c) => c.expected_tools.length > 1).slice(0, 1) })).records[0]
  }

  it('keeps an answer as the user would see it, with the works it uses', async () => {
    const { answer } = await answered('Eat 120 g a day [1].\n\nWorks used:\n- [1]')
    expect(answer!.text.trimEnd()).toBe('Eat 120 g a day.')
    expect(answer!.works).toHaveLength(1)
  })

  it('fails a case with an empty answer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await answered('')).toMatchObject({ status: 'failed', error: expect.stringMatching(/./) })
  })

  it('stops at the cap of searches', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const values = Array(768).fill(1)
    const embed = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ embedding: { values } }))
    const expected = run.createExpectedAnswers(cases)
    const searching = cases.filter((c) => c.intent_mode === 'knowledge')
    const many = Array.from({ length: 70 }, (_, i) => ({ ...searching[i % searching.length], id: `case-${i}` }))
    const capped = await start(expected as Send, { offline: false, cases: many, maxRequests: 1000 })
    expect(embed).toHaveBeenCalledTimes(run.MAX_SEARCHES)
    expect(capped.searchesSent).toBe(run.MAX_SEARCHES)
    expect(capped.stopped?.message).toContain('searches')
    expect(capped.records.filter((r) => r.status === 'answered')).toHaveLength(run.MAX_SEARCHES)
  })

  // The third run measured a coach that also added the log to a search. This one does not.
  it.each([
    { name: 'second', choices: secondRun, both: 2 },
    { name: 'third', choices: thirdRun, both: 0 },
  ])('counts what the answer step has with the choices of the $name run, which fails the gate', async ({ choices, both }) => {
    const expected = run.createExpectedAnswers(cases)
    const send: Send = async (params) => {
      if (params.stream) return expected(params)
      const message = params.messages.at(-1)?.content
      const calls = (choices.cases as { message: string; tool_calls: { name: string; arguments: string }[] }[]).find((c) => c.message === message)!.tool_calls
      const tool_calls = calls.map((fn, i) => ({ id: `call-${i}`, type: 'function', function: fn }))
      return { model: MODEL, choices: [{ index: 0, finish_reason: calls.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: null, tool_calls } }] }
    }
    const { records } = await start(send)
    const summary = summarizeAgentEval(records.flatMap((r) => r.score ?? []))
    expect(summary.tool_selection_accuracy).toBe(choices.summary.tool_selection_accuracy)
    expect(summary.two_tools).toMatchObject({ cases: 12, chosen: both, had: both })
    expect(summary.two_tools.had_rate).toBeLessThan(baseline.thresholds.two_tools_had)
  })

  it('does not score a case whose search failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('embedding down'))
    const { records } = await start(run.createExpectedAnswers(cases) as Send, { cases: cases.slice(0, 1), offline: false })
    expect(records).toMatchObject([{ status: 'failed', error: expect.stringContaining('search failed') }])
  })

  it('stops at a 429, keeps the failure out of the scores, and resumes with the missing cases', async () => {
    const answer = run.createExpectedAnswers(cases)
    let calls = 0
    const send = vi.fn<Send>((params) => {
      if (++calls === 3) throw httpError(429, 'Quota exceeded: GenerateRequestsPerDay')
      return answer(params as never)
    })
    const saved: number[] = []
    const first = await start(send, { onRecord: (_, all) => saved.push(all.length) })
    expect(send).toHaveBeenCalledTimes(3)
    expect(first.stopped).toMatchObject({ kind: 'quota', quotaPeriod: 'day' })
    expect(first.records.map((r) => r.status)).toEqual(['answered', 'answered', 'failed'])
    expect(first.records[2].score).toBeUndefined()
    expect(saved).toEqual([1, 2, 3])

    const second = await start(answer as Send, { earlier: first.records })
    expect(second.records.filter((r) => r.status === 'answered')).toHaveLength(cases.length)
    expect(second.records.map((r) => r.id)).toEqual(cases.map((c) => c.id))
    expect(second.records[2].earlier_errors).toEqual([first.records[2].error])
    expect(second.records.find((r) => r.score?.actual_tools.length === 0)?.text).toBe('ok')
  })

  it('never asks a backup model, and stops after three failures in a row', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const send = vi.fn<Send>(async () => {
      throw httpError(503, 'overloaded')
    })
    const { records, stopped } = await start(send)
    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls.every(([params]) => params.model === MODEL)).toBe(true)
    expect(stopped?.kind).toBe('repeated_failures')
    expect(records.every((r) => r.status === 'failed' && !r.score)).toBe(true)
  })

  it('stops before a case that may not fit under the request cap', async () => {
    const { records, stopped, requestsSent } = await start(run.createExpectedAnswers(cases) as Send, {
      cases: cases.filter((c) => c.expected_tools.length > 1),
      maxRequests: 6,
    })
    // Two cases took two each, and a third could take three.
    expect(requestsSent).toBe(4)
    expect(records.map((r) => r.status)).toEqual(['answered', 'answered'])
    expect(stopped?.kind).toBe('request_cap')
  })

  it('stops when the model did not read the whole prompt', async () => {
    const answer = run.createExpectedAnswers(cases)
    const send: Send = async (params) => ({ ...((await answer(params as never)) as object), usage: { prompt_tokens: 20 } })
    const { records, stopped } = await start(send, { checkPrompt: true })
    expect(stopped?.kind).toBe('prompt_missing')
    expect(records).toMatchObject([{ status: 'failed' }])
  })
})
