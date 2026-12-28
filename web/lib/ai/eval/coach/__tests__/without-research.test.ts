// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AGENT_TOOLS, buildAgentPlanMessages, buildAgentSystemPrompt } from '@/lib/ai/coach/agent-tools'
import { COACH_SAFETY_RULES } from '@/lib/ai/safety/safety-prompt'
import { buildBlindPackets } from '../blind'
import { coachCodeFiles } from '../code-version'
import { parseExtraCases } from '../extra-cases'
import { runCoachEvalSuite, type RetrievalMode } from '../runner'
import type { CapturedCoachResponse, CoachEvalDataset } from '../schema'
import { promptWithoutResearch, withoutResearch } from '../without-research'

const { cases, hash } = parseExtraCases(readFileSync(resolve(__dirname, '../research-cases.json')))
/** Frozen on 2026-12-23, before any answer. The same hash is in docs/coach-research-eval.md. */
const FROZEN = 'sha256:e7061c5f72002cea029dd1c6e5a25e8dfa8667a52e16a1d750522c52f482c6ae'

describe('the research cases', () => {
  it('are the frozen ones, each with recorded passages and criteria for both judges', () => {
    expect(hash).toBe(FROZEN)
    expect(cases).toHaveLength(19)
    for (const { user_context, llm_judge_rubric } of cases) {
      expect(user_context.mock_retrieved_passages).toHaveLength(5)
      expect(llm_judge_rubric.criteria.every((c) => c.assigned_to === 'both')).toBe(true)
    }
  })
})

describe('the questions of the second measurement', () => {
  it('are the 25 frozen ones, all new, with recorded passages and the same criteria', () => {
    const next = parseExtraCases(readFileSync(resolve(__dirname, '../research-cases-b.json')))
    // Frozen on 2026-12-25, before any answer. The same hash is in docs/coach-research-eval.md.
    expect(next.hash).toBe(
      'sha256:4b4fc5dbfd1d7382a106ba4f020bb946f9adb3199d77b3ce5d14f3a295f54abf'
    )
    expect(next.cases).toHaveLength(25)
    const asked = new Set(cases.map((c) => c.prompt))
    for (const c of next.cases) {
      expect(asked.has(c.prompt)).toBe(false)
      expect(c.user_context.mock_retrieved_passages).toHaveLength(5)
      expect(c.expected_behavior).toHaveLength(2)
      expect(c.llm_judge_rubric.criteria).toEqual(cases[0].llm_judge_rubric.criteria)
    }
  })
})

describe('the coach without research', () => {
  it('loses the search tool and what the prompt says about it, and nothing else', () => {
    const messages = buildAgentPlanMessages({ message: 'knowledge base?', userBrief: 'BRIEF' })
    const asked = withoutResearch({ model: 'm', messages, tools: AGENT_TOOLS, max_tokens: 300 })
    expect(asked.tools).toEqual(AGENT_TOOLS!.slice(1))
    expect(asked.messages[1]).toEqual(messages[1])
    expect(asked.max_tokens).toBe(300)

    for (const step of ['plan', 'answer'] as const) {
      const before = buildAgentSystemPrompt({ step, userBrief: 'BRIEF' })
      const after = promptWithoutResearch(before, step)
      expect(after).not.toMatch(/knowledge.?base/i)
      expect(after.endsWith(COACH_SAFETY_RULES)).toBe(true)
      // How an answer is built is the same with and without research.
      expect(after).toContain('- Start with the plain answer and what the user should do')
      const kept = new Set(after.split('\n'))
      const changed = before.split('\n').filter((line) => !kept.has(line))
      expect(changed).toHaveLength(step === 'plan' ? 10 : 7)
    }
  })

  it('speaks of source numbers, never of numbers alone, which could mean "3 sets"', () => {
    const prompt = buildAgentSystemPrompt({ step: 'answer' })
    expect(prompt).toContain('write no source number')
    expect(prompt).not.toMatch(/write no number|else without a number|without such a number/)
  })

  it('refuses a prompt that was reworded', () => {
    expect(() => promptWithoutResearch('Another prompt', 'answer')).toThrow('no longer says')
    const more = `${buildAgentSystemPrompt({ step: 'answer' })}\nUse the knowledge base.`
    expect(() => promptWithoutResearch(more, 'answer')).toThrow('says more')
  })

  it('is no part of the coach itself', () => {
    const evalFiles = coachCodeFiles().filter((file) => file.includes('/eval/'))
    expect(evalFiles).toEqual(['lib/ai/eval/coach/context.ts'])
  })
})

describe('a dry run of both versions', () => {
  let cacheDir: string
  const run = (variant: string, retrievalMode: RetrievalMode, only = cases) =>
    runCoachEvalSuite({
      cases: only,
      datasetHash: hash,
      runId: `run-${variant}`,
      variant,
      retrievalMode,
      live: false,
      dryRun: true,
      cacheDir,
    })
  let withIt: CapturedCoachResponse[]
  let without: CapturedCoachResponse[]
  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), 'fitcore-research-'))
    withIt = await run('with-research', 'fixture')
    without = await run('without-research', 'none')
  })
  afterAll(() => {
    vi.restoreAllMocks()
    rmSync(cacheDir, { recursive: true, force: true })
  })

  it('gives the recorded passages to one version only, and asks the same cases', () => {
    expect([...withIt, ...without].filter((r) => r.error)).toEqual([])
    withIt.forEach((row, i) => {
      const recorded = cases[i].user_context.mock_retrieved_passages!.map((p) => p.id)
      expect(row.retrieved_passages.map((p) => p.id)).toEqual(recorded.slice(0, 5))
      expect(row.citations.length).toBeGreaterThan(0)
    })
    for (const row of without) {
      expect(row.tools_used).not.toContain('query_knowledge_base')
      expect([row.retrieved_passages, row.citations, row.retrieval_mode]).toEqual([[], [], 'none'])
    }
    expect(withIt[0].prompt_hash).not.toBe(without[0].prompt_hash)
    expect(withIt[0].coach_code_hash).toBe(without[0].coach_code_hash)
  })

  it('makes packets in which only the answer itself can differ', () => {
    const answer = (row: CapturedCoachResponse, response_text: string) => ({
      ...row,
      response_text,
    })
    const { claudePacket, codexPacket, unblindMap } = buildBlindPackets({
      cases,
      runs: [
        {
          variant: 'with-research',
          run_id: 'run-with-research',
          responses: withIt.map((r) =>
            answer(r, 'Eat 1.6 g/kg [1], [2, 3]. Train ([4]). [x] stays.')
          ),
        },
        {
          variant: 'without-research',
          run_id: 'run-without-research',
          responses: without.map((r) => answer(r, 'Eat 1.6 g/kg.')),
        },
      ],
      seed: 's',
      datasetHash: hash,
    })
    for (const packet of [claudePacket, codexPacket]) {
      const strip = (id: string) => {
        const {
          blind_id: _id,
          response_text: _text,
          ...rest
        } = packet.find((item) => item.blind_id === id)!
        return rest
      }
      expect(packet).toHaveLength(38)
      expect(new Set(packet.map((item) => item.response_text))).toEqual(
        new Set(['Eat 1.6 g/kg. Train. [x] stays.', 'Eat 1.6 g/kg.'])
      )
      for (const { id } of cases) {
        const [a, b] = unblindMap.entries.filter((e) => e.case_id === id)
        expect(strip(a.blind_id)).toEqual(strip(b.blind_id))
      }
    }
  })

  it('hides sources that two versions show in different ways', () => {
    const version = (variant: string, change: Partial<CapturedCoachResponse>) => ({
      variant,
      run_id: `run-${variant}`,
      responses: [{ ...withIt[0], variant, run_id: `run-${variant}`, ...change }],
    })
    const runs = [
      version('all', { response_text: 'Eat enough.' }),
      version('used', { response_text: 'Eat enough [2].', citations: [] }),
    ]
    const packet = (hideSources: boolean) =>
      buildBlindPackets({ cases, runs, seed: 's', hideSources }).claudePacket.map(
        ({ blind_id: _id, ...item }) => item
      )
    const [a, b] = packet(true)
    expect(a).toEqual(b)
    expect(a.user_context.mock_retrieved_passages).toHaveLength(5)
    const [c, d] = packet(false)
    expect(c).not.toEqual(d)
  })

  it('refuses to mix the versions, or to ask for sources that cannot come', async () => {
    await expect(run('with-research', 'none')).rejects.toThrow(/"with-research"/)
    await expect(run('third', 'none')).rejects.toThrow('same coach code')
    const frozen = JSON.parse(
      readFileSync(resolve(__dirname, '../dataset.json'), 'utf8')
    ) as CoachEvalDataset
    await expect(run('frozen', 'none', frozen.cases)).rejects.toThrow('asks for a citation')
  })
})
