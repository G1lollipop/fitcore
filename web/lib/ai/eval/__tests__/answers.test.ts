// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  armsInTurn,
  asCounted,
  broken,
  chosen,
  citedSentences,
  drawn,
  fileOf,
  forB,
  GROK_JUDGE,
  judgesIn,
  judgesTaken,
  nextOpen,
  pairSheets,
  readClaimAnswers,
  readPairAnswers,
  readReasons,
  rowsOf,
  TESTS,
  type Answer,
  type Arm,
  type Row,
  type Support,
} from '@/lib/ai/eval/answers/data'
import { readFileSync } from 'node:fs'
import { atEqualLength, outcome, saysSo } from '@/lib/ai/eval/answers/models'
import type { Lists } from '@/lib/ai/eval/answers/lists'
import { pairSheet } from '@/lib/ai/eval/answers/sheets'
import { checkQuotes } from '@/lib/ai/eval/answers/quotes'
import { WORDINGS, withWording } from '@/lib/ai/eval/answers/wordings'
import { buildAgentSystemPrompt } from '@/lib/ai/coach/agent-tools'
import {
  cases,
  decide,
  decideRules,
  interval,
  preference,
  signTest,
  type Case,
} from '@/lib/ai/eval/answers/result'
import { readQuestions, readVectors, type Question } from '@/lib/ai/eval/retrieval/data'

const questions = readQuestions('dev')
const answer = (id: string, arm: Arm, more: Partial<Answer> = {}) =>
  ({ id, arm, text: 'Rest.', raw: 'Rest.', requests: 1, firstTextMs: 900, ...more }) as Answer

describe('what is asked', () => {
  it('is the same draw every time, only questions with a search, arms taking turns', () => {
    const first = chosen(questions, [], 100)
    expect(first).toHaveLength(100)
    expect(first.map((q) => q.id).slice(0, 3)).toEqual(chosen(questions, [], 3).map((q) => q.id))
    expect(first.every((q) => q.inScope && q.queries!.length === 1)).toBe(true)
    expect(first.slice(0, 2).map((q) => armsInTurn(questions, q.id).join(''))).toEqual(['AB', 'BA'])
  })

  it('asks round 4 about the questions that round 3 left, and a trial only for the new answers', () => {
    const ids = (test: { questions: number; from: number }) =>
      chosen(questions, [], test.questions, test).map((q) => q.id)
    const [before, now] = [ids(TESTS.limit), ids(TESTS.rules)]
    expect(now).toHaveLength(89)
    expect(now.filter((id) => before.includes(id))).toEqual([])
    const old = rowsOf({ ...TESTS['trial-1'], answers: 'none' })
    expect(old.every((r) => r.arm === 'A')).toBe(true)
    expect(nextOpen(questions, old, 40)).toMatchObject({ arm: 'B' })
  })

  it('goes on with what is open, asks a failure again last, and replaces a question left out', () => {
    const [one, two, three] = drawn(questions) as [Question, Question, Question]
    const failed = (id: string, arm: Arm, newSearch?: string): Row =>
      ({ id, arm, at: '', requests: 1, failed: 'x', ...(newSearch && { newSearch }) }) as Row
    const rows: Row[] = [failed(one.id, 'A'), answer(one.id, 'B')]
    expect(nextOpen(questions, rows, 2)).toMatchObject({ question: two, arm: 'B' })
    rows.push(answer(two.id, 'A'), answer(two.id, 'B'))
    expect(nextOpen(questions, rows, 2)).toMatchObject({ question: one, arm: 'A' })
    rows.push(failed(one.id, 'A', 'something new'))
    expect(chosen(questions, rows, 2)).toEqual([two, three])
  })
})

describe('the test questions with stored lists', () => {
  const test = TESTS.models
  const asked = readQuestions('test')
  const lists = JSON.parse(readFileSync(test.stored.lists, 'utf8')) as Lists

  it('draws by a hash, and has two different lists for every question that can be drawn', () => {
    const all = drawn(asked, test)
    expect(all).toHaveLength(130)
    expect(all.map((q) => q.id).sort()).toEqual(Object.keys(lists).sort())
    expect(all.every((q) => lists[q.id]!.A.join() !== lists[q.id]!.B.join())).toBe(true)
    expect(chosen(asked, [], 100, test)).toEqual(drawn([...asked].reverse(), test).slice(0, 100))
  })

  it('replaces a question after three failures of the same arm', () => {
    const [one, two] = drawn(asked, test) as [Question, Question]
    const failed = (arm: Arm): Row => ({ id: one.id, arm, at: '', requests: 1, failed: 'x' })
    const rows = [failed('A'), failed('B'), failed('A')]
    expect(chosen(asked, rows, 1, test)).toEqual([one])
    expect(chosen(asked, [...rows, failed('A')], 1, test)).toEqual([two])
  })

  it('knows a broken answer by its form alone', () => {
    expect(broken('Rest a day.', 'stop')).toBeUndefined()
    expect(broken('I do not know.', 'stop')).toBeUndefined()
    expect(broken(' ', 'stop')).toBe('empty')
    expect(broken('Rest a', 'length')).toContain('cut off')
    expect(broken('{"query": "rest"}', 'stop')).toBe('wrong format')
  })
})

describe('one answer', () => {
  type Sent = { stream?: boolean; model: string; messages: { role: string; content: string }[] }
  let coach: Awaited<ReturnType<typeof import('@/lib/ai/eval/answers/turn').createCoach>>
  const sent: Sent[] = []
  let reply: () => object[] = () => [{ content: 'Take 3 g a day [1]. Rest well.' }]
  const network = vi.fn()

  beforeAll(async () => {
    vi.stubEnv('GOOGLE_AI_STUDIO_API_KEY', 'none')
    vi.stubEnv('OPENAI_BASE_URL', '')
    vi.stubEnv('AI_CHAT_MODEL', '')
    vi.stubEnv('RESEARCH_BACKEND', 'service')
    vi.stubGlobal('fetch', network)
    const { createCoach } = await import('@/lib/ai/eval/answers/turn')
    coach = await createCoach({
      arms: TESTS.limit.arms,
      vectors: readVectors().vectors,
      maxRequests: 20,
      send: async (params) => {
        sent.push(params as unknown as Sent)
        const chars = params.messages.reduce((n, m) => n + String(m.content ?? '').length, 0)
        const usage = { prompt_tokens: chars, completion_tokens: 9, total_tokens: chars + 9 }
        const chunk = { model: params.model, usage }
        return (async function* () {
          for (const delta of reply()) yield { ...chunk, choices: [{ index: 0, delta }] }
          yield { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
        })()
      },
    })
  })
  afterAll(() => {
    coach.close()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('differs between the arms only in the passages, up to their limits', async () => {
    const [question] = drawn(questions)
    const a = (await coach.ask(question!, 'A', 1)) as Answer
    const b = (await coach.ask(question!, 'B', 2)) as Answer
    expect(a).toMatchObject({
      text: 'Take 3 g a day. Rest well.',
      raw: 'Take 3 g a day [1]. Rest well.',
      requests: 1,
    })
    expect(a.cited).toHaveLength(1)
    expect(sent.map((s) => s.model)).toEqual(Array(2).fill('gemini-3.5-flash-lite'))
    const [toA, toB] = sent.map(({ messages }) => messages)
    const without = (messages: Sent['messages']) => messages.filter((m) => m.role !== 'tool')
    expect(without(toA!)).toEqual(without(toB!))
    const research = [toA!, toB!].map((m) => m.find(({ role }) => role === 'tool')!.content.length)
    expect(research[0]).toBeLessThan(12_000 + 2_000)
    expect(research[1]).toBeGreaterThan(16_000)
    expect(research[1]).toBeLessThan(24_000 + 3_000)
    expect(b.given.length).toBeGreaterThan(a.given.length)
    expect(network).not.toHaveBeenCalled()
  })

  it('differs in the rules only in the line about source numbers', () => {
    const prompt = buildAgentSystemPrompt({ step: 'answer' })
    const [old, now] = (['old', 'first'] as const).map((w) => withWording(prompt, w))
    expect(old!.replace(WORDINGS.old, WORDINGS.first)).toBe(now)
    expect([old, now]).toContain(prompt)
    expect(() => withWording('Something else', 'old')).toThrow('none of the wordings')
  })

  it('stops when the model wants a search that has no stored vector', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const call = { name: 'query_knowledge_base', arguments: '{"query":"never asked before"}' }
    reply = () => [{ tool_calls: [{ index: 0, id: 'x', type: 'function', function: call }] }]
    const row = await coach.ask(drawn(questions)[1]!, 'A', 1)
    expect(row).toMatchObject({ newSearch: 'never asked before', requests: 1 })
    expect(network).not.toHaveBeenCalled()
  })

  it('hands over a stored list whole, also more than 12 pieces, and has no other search', async () => {
    coach.close()
    const list = Array.from({ length: 20 }, (_, i) => ({
      id: `${i}`,
      source: `work-${i % 7}.txt`,
      text: `Piece number ${i}. ${'word '.repeat(200)}`.trim(),
    }))
    const { createCoach } = await import('@/lib/ai/eval/answers/turn')
    const stored = await createCoach({
      arms: TESTS.models.arms,
      vectors: readVectors().vectors,
      maxRequests: 9,
      listOf: (_, arm) => (arm === 'A' ? list : list.slice().reverse()),
      send: async (params) => {
        sent.push(params as unknown as Sent)
        const usage = { prompt_tokens: 99_999, completion_tokens: 9, total_tokens: 1 }
        return (async function* () {
          for (const delta of reply())
            yield { model: params.model, usage, choices: [{ index: 0, delta, finish_reason: end }] }
        })()
      },
    })
    let end = 'stop'
    reply = () => [{ content: 'Rest a day [1].' }]
    const [question] = drawn(questions)
    for (const arm of ['A', 'B'] as const) {
      const row = (await stored.ask(question!, arm, 1)) as Answer
      expect(row.given).toHaveLength(20)
      const read = sent.at(-1)!.messages.find((m) => m.role === 'tool')!.content
      expect(read.indexOf('number 0.') < read.indexOf('number 19.')).toBe(arm === 'A')
    }
    reply = () => [{ content: '{"query": "rest"}' }]
    expect(await stored.ask(question!, 'A', 1)).toMatchObject({
      failed: expect.stringContaining('wrong format'),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const other = drawn(questions)[1]!.queries![0]
    const call = { name: 'query_knowledge_base', arguments: JSON.stringify({ query: other }) }
    end = 'tool_calls'
    reply = () => [{ tool_calls: [{ index: 0, id: 'x', type: 'function', function: call }] }]
    expect(await stored.ask(question!, 'A', 1)).toMatchObject({ newSearch: other })
    stored.close()
  })
})

describe('what the judges get and say', () => {
  it('shows every pair once and 20 again on another sheet with the sides swapped', () => {
    const ids = Array.from({ length: 100 }, (_, i) => `q${i}`)
    const sheets = pairSheets(ids, 10)
    const all = sheets.flat()
    const first = all.filter((p) => !p.repeat)
    expect([sheets.length, first.length, all.length]).toEqual([12, 100, 120])
    expect(first.filter((p) => p.left === 'A')).toHaveLength(50)
    for (const p of all.filter((x) => x.repeat))
      expect(first.find((f) => f.id === p.id)!.left).not.toBe(p.left)
    expect(sheets.every((s) => new Set(s.map((p) => p.id)).size === s.length)).toBe(true)
  })

  it('finds the sentences that name a source and are shown', () => {
    const raw =
      'Yes. Take 3 g [1, 2]. Rest a day. [3] Drink water.\n\n- **Sleep:** 8 hours [1].\n- Rest [2-4] minutes.\n\nWorks: [1], [2]\nSources:\n- A work [1]'
    const text =
      'Yes. Take 3 g. Rest a day. Drink water.\n\n- **Sleep:** 8 hours.\n- Rest [2-4] minutes.\n\nWorks:'
    expect(citedSentences({ raw, text })).toEqual([
      'Take 3 g [1, 2].',
      'Rest a day. [3]',
      '- **Sleep:** 8 hours [1].',
    ])
  })

  it('counts a quoted number only with words of its passage, and shows both arms alike', () => {
    const passages = [
      { id: 'a', source: 'one', text: 'Training twice a week is enough. It was "low" [n = 12].' },
      { id: 'b', source: 'two', text: 'Sleep for eight hours.' },
    ]
    const raw =
      'Train twice [1: "twice a week. Is"]. Eat [1: “was "low" [n = 12]”]. Sleep [2: "for nine hours"; 1: "a week is enough"]. Rest [1] for [2-4] min [16:8] [2: "for eight'
    const row = answer('q', 'B', { raw })
    expect(asCounted(row, TESTS['trial-3'].arms.B, passages).raw).toBe(
      'Train twice [1]. Eat [1]. Sleep [1]. Rest for [2-4] min [16:8]'
    )
    expect(asCounted(row, TESTS['trial-3'].arms.A, passages)).toBe(row)
  })

  it('does not take a title for words of the passage, nor a marker on its way for a whole one', () => {
    const passagesOf = () => [
      {
        title: 'Sleep and strength in adults',
        text: 'Sleep and strength in adults. Sleep helps a lot.',
      },
    ]
    const check = (text: string) => checkQuotes(text, passagesOf)
    expect(check('Sleep [1: "sleep and strength in"].').text).toBe('Sleep [0].')
    expect(check('Sleep [1: "sleep helps a lot"].').text).toBe('Sleep [1].')
    expect(check('Sleep [1: "sleep helps. A')).toEqual({
      text: 'Sleep ',
      open: '[1: "sleep helps. A',
    })
  })

  it('takes only a complete sheet', () => {
    const good = 'p001 overall=L answers== correct=R useful=L | short\n'
    expect(readPairAnswers(good, ['p001']).p001).toEqual({
      overall: 'L',
      answers: '=',
      correct: 'R',
      useful: 'L',
    })
    expect(() => readPairAnswers(good, ['p001', 'p002'])).toThrow('Missing: p002')
    expect(() => readPairAnswers(good + good, ['p001'])).toThrow('twice')
    expect(readClaimAnswers('c001 y n o | why', { c001: 3 }).c001).toEqual(['y', 'n', 'o'])
    expect(readReasons(`${good}c001 y n | (2) not said\nc002 y\n`)).toEqual({
      p001: 'short',
      c001: '(2) not said',
    })
    expect(() => readClaimAnswers('c001 y n', { c001: 3 })).toThrow('2 letters for 3')
  })

  it('asks with stored lists what the works do not answer, and nothing else is changed', () => {
    const [plain, more] = [pairSheet([]), pairSheet([], true)]
    expect(plain).not.toContain('gap')
    expect(more).toContain('useful=L gap=- | the reason, in at most 20 words\nL is the left answer')
    expect(
      more
        .replace(/- gap: [^]*?neither does\.\n/, '')
        .replace(' gap=-', '')
        .replace(' gap has its own letters, above.', '')
    ).toBe(plain)
    const line = 'p001 overall=L answers== correct=R useful=L gap=N | short'
    expect(readPairAnswers(line, ['p001'], true).p001).toMatchObject({ overall: 'L', gap: 'N' })
    expect(() => readPairAnswers(line, ['p001'])).toThrow('Not in the format')
  })

  it('counts who says that the works hold no answer', () => {
    const says = (gap: string, left: Arm) =>
      saysSo(
        { pairs: { opus: { p: { gap } } } } as unknown as Parameters<typeof saysSo>[0],
        'opus',
        { key: 'p', id: 'q', left, repeat: false }
      )
    expect([says('L', 'B'), says('L', 'A'), says('=', 'A'), says('N', 'A')]).toEqual([1, -1, 0, 0])
    expect(says('-', 'A')).toBeUndefined()
  })

  it('counts a side for the arm that stood there', () => {
    expect([forB('L', 'B'), forB('R', 'A'), forB('L', 'A'), forB('=', 'A')]).toEqual([1, 1, -1, 0])
  })
})

describe('the rule', () => {
  const made = (overall: number, letters: Record<Arm, Support[]>, later = 100): Case => {
    const said = { overall, answers: 0, correct: 0, useful: 0 }
    return {
      id: 'q',
      answers: { A: answer('q', 'A'), B: answer('q', 'B', { firstTextMs: 900 + later }) },
      said: { opus: said, sonnet: said },
      support: { opus: letters, sonnet: letters },
    }
  }
  const fine: Record<Arm, Support[]> = { A: ['y'], B: ['y'] }
  const many = (n: number, c: Case) => Array.from({ length: n }, () => c)

  it('changes the app only for a clear gain that does not cost claims or time', () => {
    const better = [...many(40, made(1, fine)), ...many(10, made(-1, fine))]
    expect(decide(better)).toMatchObject({ verdict: 'better', recommend: 'change to B' })
    const slow = [...many(40, made(1, fine, 1500)), ...many(10, made(-1, fine, 1500))]
    expect(decide(slow)).toMatchObject({ verdict: 'better', recommend: 'keep A' })
    const wrong = better.map((c) => made(c.said.opus!.overall, { A: ['y'], B: ['n'] }))
    expect(decide(wrong)).toMatchObject({ unsupported: 'clearly more', recommend: 'keep A' })
  })

  it('keeps the app when no difference is shown, unless unsupported claims clearly fall', () => {
    const even = (letters: Record<Arm, Support[]>) => [
      ...many(25, made(1, letters)),
      ...many(25, made(-1, letters)),
    ]
    expect(decide(even(fine))).toMatchObject({
      verdict: 'no difference shown',
      recommend: 'keep A',
    })
    expect(decide(even({ A: ['n'], B: ['y'] })).recommend).toBe('change to B')
    expect(decide(many(30, made(-1, { A: ['n'], B: ['y'] }))).recommend).toBe('keep A')
  })

  it('keeps a new wording only when fewer numbers are wrong, and nothing else is lost', () => {
    const cited = (c: Case, a: number, b: number): Case => ({
      ...c,
      answers: {
        A: { ...c.answers.A, cited: Array(a).fill('x') },
        B: { ...c.answers.B, cited: Array(b).fill('x') },
      },
    })
    const fewer: Record<Arm, Support[]> = { A: ['y', 'n'], B: ['y'] }
    const good = many(40, cited(made(0, fewer), 1, 1))
    expect(decideRules(good, good).wording).toBe('new')
    const silent = many(40, cited(made(0, { A: ['y', 'n'], B: [] }), 1, 0))
    expect(decideRules(silent, silent)).toMatchObject({ stillCites: false, wording: 'old' })
    const worse = many(40, cited(made(-1, fewer), 1, 1))
    expect(decideRules(worse, worse)).toMatchObject({ asGood: false, wording: 'old' })
    const same = many(40, cited(made(0, fine), 1, 1))
    expect(decideRules(same, same)).toMatchObject({ fewerUnsupported: false, wording: 'old' })
  })

  it('decides between the models only by the interval of the overall verdict', () => {
    expect(outcome([...many(40, made(1, fine)), ...many(10, made(-1, fine))])).toBe('shown better')
    expect(outcome([...many(26, made(1, fine)), ...many(24, made(-1, fine))])).toBe(
      'no difference shown'
    )
    expect(outcome(many(30, made(-1, fine)))).toBe('shown worse')
  })

  it('takes the length out of the main measure', () => {
    const long = (overall: number, words: number): Case => {
      const c = made(overall, fine)
      return { ...c, answers: { ...c.answers, B: { ...c.answers.B, text: 'x '.repeat(words) } } }
    }
    // The longer one always wins: at equal length nothing is left.
    expect(atEqualLength([long(1, 2), long(1, 2), long(0, 1)])).toBeCloseTo(0)
    expect(atEqualLength(many(4, long(1, 3)))).toBe(1)
  })

  it('has the usual tests', () => {
    expect(signTest(5, 0)).toBeCloseTo(0.0625)
    expect(signTest(3, 3)).toBe(1)
    const { value, low, high } = interval([0, 1, 0, 1], (r) => r.reduce((a, b) => a + b, 0) / 4)
    expect(value).toBe(0.5)
    expect(low).toBeLessThan(0.5)
    expect(high).toBeGreaterThan(0.5)
  })
})

describe('a single grok-4.7 judge', () => {
  it('is taken from --judge, saved as grok-4.7, and read from .grok.txt', () => {
    expect(judgesTaken()).toEqual(['opus', 'sonnet'])
    expect(judgesTaken('grok-4.7')).toEqual([GROK_JUDGE])
    expect(judgesTaken('grok')).toEqual([GROK_JUDGE])
    expect(() => judgesTaken('opus')).toThrow('--judge is grok-4.7')
    expect(fileOf('opus')).toBe('opus')
    expect(fileOf(GROK_JUDGE)).toBe('grok')
    expect(judgesIn({ pairs: { opus: {}, sonnet: {} }, claims: {} })).toEqual(['opus', 'sonnet'])
    expect(judgesIn({ pairs: { [GROK_JUDGE]: {} }, claims: {} })).toEqual([GROK_JUDGE])
  })

  it('averages only the judge that ran, and keeps swapped repeats as that judge against itself', () => {
    const said = { overall: 1, answers: 0, correct: 0, useful: 0 }
    const grok: Case = {
      id: 'q',
      answers: { A: answer('q', 'A'), B: answer('q', 'B') },
      said: { [GROK_JUDGE]: said },
      support: { [GROK_JUDGE]: { A: ['y'], B: ['n'] } },
    }
    expect(preference('overall')([grok])).toBe(1)
    const rows = [
      answer('q', 'A', { given: [], cited: [] }),
      answer('q', 'B', { given: [], cited: [] }),
    ]
    const judged = {
      pairs: {
        [GROK_JUDGE]: {
          p001: {
            overall: 'L' as const,
            answers: '=' as const,
            correct: '=' as const,
            useful: '=' as const,
          },
          p002: {
            overall: 'R' as const,
            answers: '=' as const,
            correct: '=' as const,
            useful: '=' as const,
          },
        },
      },
      claims: { [GROK_JUDGE]: {} },
    }
    const built = cases(
      rows,
      [
        { key: 'p001', id: 'q', left: 'B', repeat: false },
        { key: 'p002', id: 'q', left: 'A', repeat: true },
      ],
      [],
      judged
    )
    expect(built).toHaveLength(1)
    expect(built[0]!.said[GROK_JUDGE]!.overall).toBe(1)
    expect(built[0]!.said.opus).toBeUndefined()
    expect(built[0]!.said.sonnet).toBeUndefined()
  })
})
