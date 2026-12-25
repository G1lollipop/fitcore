// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentGoldenCase } from '../metrics'
import { summarizeAgentEval } from '../metrics'
import dataset from '../agent-golden-set.json'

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
  run.runAgentEval({ cases, send, pinnedModel: MODEL, maxRequests: 60, delayMs: 0, ...more })
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

describe('the golden set', () => {
  it('holds only questions that reach the planner, in English, with tools that exist', async () => {
    const { AGENT_TOOLS } = await import('@/lib/ai/agent-tools')
    const { coachFirst, guardContext } = await import('@/lib/ai/coach-safety-guard')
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
      sent.push(params)
      return answer(params)
    }
    const { records, requestsSent } = await start(send)
    expect(requestsSent).toBe(cases.length)
    expect(records.every((r) => r.score?.tool_set_match)).toBe(true)

    // The cases written after the first run are counted apart.
    const { by_round: rounds } = summarizeAgentEval(records.flatMap((r) => r.score ?? []))
    expect(rounds).toMatchObject({ 1: { total: { cases: 42, correct: 42 } }, 2: { total: { cases: 13, correct: 13 } } })

    const { openai } = await import('@/lib/ai/openai-compatible-client')
    const { createAgentPlan } = await import('@/lib/ai/plan-step')
    const { formatUserBrief } = await import('@/lib/ai/coach-context')
    const app = vi.spyOn(openai.chat.completions, 'create').mockImplementation(send as never)
    await createAgentPlan({ message: cases[0].message, conversationHistory: [], userBrief: formatUserBrief(run.EVAL_USER), notes: [] })
    expect(sent[0]).toEqual(app.mock.calls[0][0])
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
    expect(second.requestsSent).toBe(cases.length - 2)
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

  it('stops at the request cap', async () => {
    const { records, stopped, requestsSent } = await start(run.createExpectedAnswers(cases) as Send, { maxRequests: 2 })
    expect(requestsSent).toBe(2)
    expect(records).toHaveLength(2)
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
