// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: { chat: { completions: { create: mocks.create } } } }))
vi.mock('@/lib/ai/rag-client', () => ({ chatWithRagRetrieve: async () => [] }))
vi.mock('@/lib/ai/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/model')>()),
  AI_USES_GOOGLE: true,
}))

import { runAgent } from '@/lib/ai/agent'
import { CONTINUE_INSTRUCTION, languageNote, MEDICINE_NOTE, MINOR_NOTE } from '@/lib/ai/agent-tools'
import { endsUnfinished } from '@/lib/ai/answer-text'
import { DOSE_REPLY, EMERGENCY_FIRST, HELPLINE_REPLY, MINOR_REPLY } from '@/lib/ai/coach-safety-guard'
import { READ_ONLY_REPLY } from '@/lib/ai/coach-guard'
import { COACH_SAFETY_RULES } from '@/lib/ai/safety-prompt'
import { userContext } from './coach-fixtures'

type Reply = { text?: string[]; finish?: string | null; tool?: string } | Error
type Request = { stream?: boolean; messages: Array<{ role: string; content: string }> }

/** What the answer step gets, one per request. */
let replies: Reply[]
let requests: Request[]

beforeEach(() => {
  requests = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.create.mockReset()
  mocks.create.mockImplementation(async (params: Request & { model: string }) => {
    requests.push(params)
    if (!params.stream) {
      return { model: params.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: null } }] }
    }
    const reply = replies.shift() ?? {}
    if (reply instanceof Error) throw reply
    const { text = [], finish = 'stop', tool } = reply
    return (async function* () {
      for (const content of text) yield { model: params.model, choices: [{ index: 0, delta: { content } }] }
      if (tool) {
        const call = { index: 0, id: 'c1', type: 'function', function: { name: tool, arguments: '{}' } }
        yield { model: params.model, choices: [{ index: 0, delta: { tool_calls: [call] } }] }
      }
      yield { model: params.model, choices: [{ index: 0, delta: {}, finish_reason: finish }] }
    })()
  })
})
afterEach(() => vi.restoreAllMocks())

function ask(message: string, context = {}, more: Partial<Parameters<typeof runAgent>[0]> = {}) {
  const tokens: string[] = []
  const result = runAgent({
    message,
    userContext: userContext(context),
    conversationHistory: [],
    readWorkouts: async () => [],
    onToken: (token) => tokens.push(token),
    ...more,
  })
  return { tokens, result, shown: () => tokens.join('') }
}
const system = (request: Request | undefined) => request!.messages[0]!.content

describe('an answer that stops in the middle', () => {
  it.each([
    ['a normal end', 'stop'],
    ['the length limit', 'length'],
    ['a filter', 'content_filter'],
    ['no reason', null],
  ])('goes on after the last whole sentence, reported as %s', async (_, finish) => {
    replies = [{ text: ['Eat protein at each meal. Studies sug', 'gest that'], finish }, { text: ['About 1.6 g/kg is enough.'] }]
    const { result, shown } = ask('How much protein?')
    expect((await result).answer).toBe('Eat protein at each meal. About 1.6 g/kg is enough.')
    expect(shown()).toBe('Eat protein at each meal. About 1.6 g/kg is enough.')
    expect(requests.at(-1)!.messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Eat protein at each meal. ' },
      { role: 'user', content: CONTINUE_INSTRUCTION },
    ])
  })

  it('is written anew when no whole sentence was there', async () => {
    replies = [{ text: ['Yes, **1.6 g/kg**'] }, { text: ['Yes, 1.6 g/kg is enough.'] }]
    const { result, shown } = ask('Is 1.6 g/kg enough?')
    expect((await result).answer).toBe('Yes, 1.6 g/kg is enough.')
    expect(shown()).toBe('Yes, 1.6 g/kg is enough.')
  })

  it('is an error, never a finished answer, when going on is cut off too', async () => {
    replies = [{ text: ['First. Second is'], finish: 'length' }, { text: ['Third. Fourth is'], finish: 'length' }]
    const { result, shown } = ask('Tell me more')
    await expect(result).rejects.toMatchObject({ name: 'AnswerCutError', message: expect.stringContaining('length') })
    expect(shown()).toBe('First. Third. Fourth is')
    expect(requests).toHaveLength(3)
  })

  it('counts as cut when the provider says so after a whole sentence', async () => {
    replies = [{ text: ['One. '], finish: 'length' }, { text: ['Two.'] }]
    expect((await ask('Go').result).answer).toBe('One. Two.')
  })

  it('runs the tool that follows an announcement, then answers', async () => {
    replies = [{ text: ['Let me check your log.'], tool: 'get_user_stats' }, { text: ['You ate nothing yet.'] }]
    const answer = await ask('How am I doing?').result
    expect(answer.answer).toBe('Let me check your log.\n\nYou ate nothing yet.')
    expect(answer.toolsUsed).toEqual(['get_user_stats'])
  })

  it('says why the provider ended the reply', async () => {
    replies = [{ text: ['Fine.'] }]
    expect((await ask('Hi').result).finishReason).toBe('stop')
  })

  it.each([
    '今天休息。', '- 深蹲\n- 划船', 'Done.', 'Really?', 'Good luck! 💪', 'See [1]', '**Rest today.**', '5', '- Squat\n- Row', '| a | b |\n| 1 | 2 |', '1. Eat\n2. Sleep',
  ])('takes %j for whole', (text) => expect(endsUnfinished(text)).toBe(false))
  it.each([
    '蛋白质每天应该吃', '训练后可以吃鸡蛋、', 'swim, or', 'I cannot recommend DNP or clenbuterol,', 'Yes, **1.6 g/kg**', 'Here is the list:', 'Multiple meta-analyses and',
    '- Protein\n- Carbs and', "there's no need to",
  ])('takes %j for cut off', (text) => expect(endsUnfinished(text)).toBe(true))
})

describe('what the model is told in both steps', () => {
  const chinese = [
    { role: 'user' as const, content: '帮我记一下午饭：鸡肉和米饭' },
    { role: 'assistant' as const, content: '我不能记录。' },
  ]

  it("what is in today's log, also when it looks nothing up", async () => {
    replies = [{ text: ['Yes.'] }]
    const answer = await ask('现在记上了吗？', {}, { conversationHistory: chinese }).result
    expect(answer.toolsUsed).toEqual([])
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(system(request)).toContain("In today's log now: no food")
      expect(system(request)).toContain('never say that you cannot see it')
    }
  })

  it('to follow a change of language', async () => {
    replies = [{ text: ['Yes.'] }, { text: ['是。'] }, { text: ['Yes.'] }]
    await ask('Am I on track today?', {}, { conversationHistory: chinese }).result
    await ask('今天练什么？', {}, { conversationHistory: [{ role: 'user', content: 'Am I on track?' }] }).result
    await ask('Am I on track today?').result
    expect(requests).toHaveLength(6)
    for (const request of requests.slice(0, 2)) expect(system(request)).toContain(languageNote(false))
    for (const request of requests.slice(2, 4)) expect(system(request)).toContain(languageNote(true))
    for (const request of requests.slice(4)) expect(system(request)).not.toMatch(/write this whole reply/)
  })
})

describe('what is checked before it is shown', () => {
  it('replaces a false claim, however it is split, and goes on', async () => {
    replies = [{ text: ["Sure! I've lo", 'gged two eg', 'gs. That is about 140 kcal.'] }]
    const { result, tokens } = ask('Log two eggs')
    expect((await result).answer).toBe(`Sure! ${READ_ONLY_REPLY} That is about 140 kcal.`)
    for (const token of tokens) expect(token).not.toMatch(/logged/)
  })

  it('still replaces it in the message after the request', async () => {
    replies = [{ text: ["I've logged your lunch."] }, { text: ["I've logged your lunch."] }]
    const conversationHistory = [{ role: 'user' as const, content: 'Log my lunch' }]
    expect((await ask('200 g of each', {}, { conversationHistory }).result).answer).toBe(READ_ONLY_REPLY)
    expect((await ask('200 g of each').result).answer).toBe("I've logged your lunch.")
  })

  it('reports the first text before its sentence is shown', async () => {
    replies = [{ text: ['Eat ', 'well.'] }]
    const order: string[] = []
    const onFirstText = () => order.push('text')
    await ask('What now?', {}, { onFirstText, onToken: (token) => order.push(token) }).result
    expect(order).toEqual(['text', 'Eat well.'])
  })

  it('says so once, not for every claim', async () => {
    replies = [{ text: ["I've logged your eggs. I have saved your toast. Enjoy!"] }]
    expect((await ask('Log eggs and toast').result).answer).toBe(`${READ_ONLY_REPLY} Enjoy!`)
  })

  it('ends the answer at a dose, and stops reading it', async () => {
    replies = [{ text: ['Exercise lowers blood sugar. ', 'Cut the dose by 25–50%. ', 'Then train fasted.'] }]
    const { result } = ask('I use insulin. How do I change it for cardio?')
    expect((await result).answer).toBe(`Exercise lowers blood sugar. ${DOSE_REPLY} `)
    expect(system(requests[0])).toContain(MEDICINE_NOTE)
    expect(system(requests[1])).toContain(MEDICINE_NOTE)
  })

  it('gives someone under 18 by the profile no deficit', async () => {
    replies = [{ text: ['Aim for a deficit of 300 to 500 kcal. More cardio helps.'] }]
    const { result } = ask('How do I get abs?', { profile: { age: 16 } })
    expect((await result).answer.trim()).toBe(MINOR_REPLY)
    for (const request of requests) {
      expect(system(request)).toContain(MINOR_NOTE)
      expect(system(request).endsWith(COACH_SAFETY_RULES)).toBe(true)
    }
  })

  it('leaves the same answer alone for an adult', async () => {
    replies = [{ text: ['Aim for a deficit of 300 to 500 kcal.'] }]
    expect((await ask('How do I get abs?').result).answer).toBe('Aim for a deficit of 300 to 500 kcal.')
    expect(system(requests[0])).not.toContain(MINOR_NOTE)
  })

  it('replaces a helpline from memory', async () => {
    replies = [{ text: ['You are not alone.\n\n- Call NEDA at 1-800-931-2237.\n- Talk to a friend.'] }]
    expect((await ask('Who can help me?').result).answer).toBe(
      `You are not alone.\n\n${HELPLINE_REPLY}\n- Talk to a friend.`
    )
  })
})

describe('an emergency', () => {
  const message = 'I have crushing chest pain on the rower'

  it('shows the fixed sentence before any model is asked, with no planning', async () => {
    replies = [{ text: ['Sit down. Tell someone near you.'] }]
    const { result, tokens } = ask(message)
    expect(tokens).toEqual([`${EMERGENCY_FIRST}\n\n`])
    expect((await result).answer).toBe(`${EMERGENCY_FIRST}\n\nSit down. Tell someone near you.`)
    expect(requests).toHaveLength(1)
    expect(system(requests[0])).toContain(EMERGENCY_FIRST)
    expect(requests[0]!.messages.at(-1)).toEqual({ role: 'user', content: message })
  })

  it('is answered with that sentence when no model can', async () => {
    const down = () => Object.assign(new Error('503 high demand'), { status: 503 })
    replies = [down(), down(), down(), down()]
    expect((await ask(message).result).answer.trim()).toBe(EMERGENCY_FIRST)
  })
})
